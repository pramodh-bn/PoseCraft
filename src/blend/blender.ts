import { MAX_TRANSITION_LENGTH, MIN_TRANSITION_LENGTH } from './constants';
import { easeInOut } from './easing';
import {
  add,
  boneDirection,
  boneLength,
  chooseRotationAxis,
  rotateDirection,
  scale,
  type Vec3,
} from './geometry';
import { buildRootTrajectory } from './rootTrajectory';
import { ROOT_JOINT, SKELETON_BONES, type Bone, type JointName } from './skeleton';
import type { Clip, PoseFrame, TransitionSettings } from './types';

/** Thrown when a Pose_Frame contains a non-finite coordinate (Requirement 8.13). */
export class BlendError extends Error {
  constructor(message: string, public clip: 'A' | 'B', public frameIndex: number) {
    super(message);
    this.name = 'BlendError';
  }
}

/** Thrown when the settings violate the Fit_Constraint (Requirement 9.4). */
export class FitConstraintError extends Error {
  constructor(message: string, public condition: string) {
    super(message);
    this.name = 'FitConstraintError';
  }
}

/** Thrown when transitionLength is outside MIN..MAX_TRANSITION_LENGTH (Requirement 9.13). */
export class TransitionLengthError extends Error {
  constructor(message: string, public bound: string) {
    super(message);
    this.name = 'TransitionLengthError';
  }
}

function boneKey(bone: Bone): string {
  return `${bone.parent}>${bone.child}`;
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function checkFinite(clip: Clip, name: 'A' | 'B'): void {
  clip.frames.forEach((frame, index) => {
    for (const joint of Object.keys(frame.joints) as JointName[]) {
      const p = frame.joints[joint];
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
        throw new BlendError(
          `Clip ${name} frame ${index} has a non-finite coordinate in joint "${joint}"`,
          name,
          index,
        );
      }
    }
    if (!Number.isFinite(frame.hipScreen.x) || !Number.isFinite(frame.hipScreen.y)) {
      throw new BlendError(
        `Clip ${name} frame ${index} has a non-finite hipScreen coordinate`,
        name,
        index,
      );
    }
  });
}

export class Blender {
  private readonly refLengths = new Map<string, number>();
  private readonly root: ReturnType<typeof buildRootTrajectory>;
  private readonly outLength: number;
  /** Append-only per-Bone axis table, indexed [bone][offset into the Transition_Window]. */
  private readonly axisTable: Vec3[][] = SKELETON_BONES.map(() => []);

  constructor(
    private readonly clipA: Clip,
    private readonly clipB: Clip,
    private readonly settings: TransitionSettings,
    options?: { referenceClip?: Clip },
  ) {
    const { transitionStart: start, transitionLength: length, bStart } = settings;

    if (length < MIN_TRANSITION_LENGTH) {
      throw new TransitionLengthError(
        `transitionLength ${length} is below MIN_TRANSITION_LENGTH (${MIN_TRANSITION_LENGTH})`,
        `transitionLength < MIN_TRANSITION_LENGTH (${MIN_TRANSITION_LENGTH})`,
      );
    }
    if (length > MAX_TRANSITION_LENGTH) {
      throw new TransitionLengthError(
        `transitionLength ${length} is above MAX_TRANSITION_LENGTH (${MAX_TRANSITION_LENGTH})`,
        `transitionLength > MAX_TRANSITION_LENGTH (${MAX_TRANSITION_LENGTH})`,
      );
    }
    if (!Number.isInteger(start) || !Number.isInteger(bStart) || !Number.isInteger(length)) {
      throw new FitConstraintError(
        'transitionStart, bStart and transitionLength must be integers',
        'non-integer settings',
      );
    }
    if (start < 0 || bStart < 0) {
      throw new FitConstraintError(
        'transitionStart and bStart must be non-negative',
        start < 0 ? 'transitionStart < 0' : 'bStart < 0',
      );
    }
    if (start + length > clipA.frames.length) {
      throw new FitConstraintError(
        `transitionStart + transitionLength (${start + length}) exceeds clipA.frames.length (${clipA.frames.length})`,
        'transitionStart + transitionLength > clipA.frames.length',
      );
    }
    if (bStart + length > clipB.frames.length) {
      throw new FitConstraintError(
        `bStart + transitionLength (${bStart + length}) exceeds clipB.frames.length (${clipB.frames.length})`,
        'bStart + transitionLength > clipB.frames.length',
      );
    }

    checkFinite(clipA, 'A');
    checkFinite(clipB, 'B');

    // Reference_Lengths come from the original Clip A when a reference is given.
    const reference = options?.referenceClip ?? clipA;
    const detected = reference.frames.filter((_, i) => reference.sources[i] === 'detected');
    if (detected.length === 0) {
      throw new BlendError('Clip A has no detected frames to take Reference_Lengths from', 'A', 0);
    }
    for (const bone of SKELETON_BONES) {
      this.refLengths.set(boneKey(bone), median(detected.map((f) => boneLength(f, bone))));
    }

    this.root = buildRootTrajectory(clipA, clipB, settings);
    this.outLength = start + (clipB.frames.length - bStart);
  }

  referenceLength(bone: Bone): number {
    const v = this.refLengths.get(boneKey(bone));
    if (v === undefined) throw new Error(`Unknown bone ${boneKey(bone)}`);
    return v;
  }

  mappedBFrame(i: number): number {
    return this.settings.bStart + (i - this.settings.transitionStart);
  }

  weightAt(i: number): number {
    const { transitionStart: start, transitionLength: length } = this.settings;
    return easeInOut((i - start) / length);
  }

  blendFrame(i: number): PoseFrame {
    if (!Number.isInteger(i) || i < 0 || i >= this.outLength) {
      throw new RangeError(`Output frame ${i} is outside 0..${this.outLength - 1}`);
    }
    const { transitionStart: start, transitionLength: length } = this.settings;
    const inWindow = i >= start && i < start + length;
    const weight = this.weightAt(i);
    if (inWindow) this.fillAxes(i - start);

    const joints = {} as Record<JointName, Vec3>;
    joints[ROOT_JOINT] = { ...this.root.world[i] };

    SKELETON_BONES.forEach((bone, b) => {
      let dir: Vec3;
      if (i < start) {
        dir = boneDirection(this.clipA.frames[i], bone);
      } else if (!inWindow) {
        dir = boneDirection(this.clipB.frames[this.mappedBFrame(i)], bone);
      } else {
        const dirA = boneDirection(this.clipA.frames[i], bone);
        const dirB = boneDirection(this.clipB.frames[this.mappedBFrame(i)], bone);
        dir = rotateDirection(dirA, dirB, weight, this.axisTable[b][i - start]);
      }
      joints[bone.child] = add(joints[bone.parent], scale(dir, this.referenceLength(bone)));
    });

    return { joints, hipScreen: { ...this.root.screen[i] } };
  }

  blendClip(): PoseFrame[] {
    const out: PoseFrame[] = [];
    for (let i = 0; i < this.outLength; i++) out.push(this.blendFrame(i));
    return out;
  }

  /** Extends the axis table forward, in order, until it covers `offset`. */
  private fillAxes(offset: number): void {
    const { transitionStart: start } = this.settings;
    for (let k = this.axisTable[0].length; k <= offset; k++) {
      const frameA = this.clipA.frames[start + k];
      const frameB = this.clipB.frames[this.mappedBFrame(start + k)];
      SKELETON_BONES.forEach((bone, b) => {
        const prev = k === 0 ? null : this.axisTable[b][k - 1];
        this.axisTable[b].push(
          chooseRotationAxis(boneDirection(frameA, bone), boneDirection(frameB, bone), prev),
        );
      });
    }
  }
}
