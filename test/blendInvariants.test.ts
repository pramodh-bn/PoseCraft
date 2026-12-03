// Regression tests for the blend invariants (mashup-video task 2.19; Requirements 8.1, 8.2, 8.3, 20.5).
// Identity: blend-test-page 13.1. Constant bone lengths: blend-test-page 12.1.
import { describe, expect, it } from 'vitest';
import { Blender } from '../src/blend/blender';
import { add, boneDirection, boneLength, scale as scaleVec } from '../src/blend/geometry';
import { ROOT_JOINT, SKELETON_BONES, type JointName } from '../src/blend/skeleton';
import { scaleClip } from '../src/blend/timeScale';
import type { Clip, PoseFrame, TransitionSettings } from '../src/blend/types';
import { parseSampleClip } from '../src/extract/sampleClip';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const IDENTITY_TOLERANCE = 1e-6; // metres, absolute
const LENGTH_TOLERANCE = 1e-6; // relative

function loadClip(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const frames = raw.frames.map((f) => {
    if (f === null) throw new Error(`${name} has an undetected frame`);
    return f;
  });
  return { frames, sources: frames.map(() => 'detected' as const) };
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Rebuilds every frame from the clip's own per-Bone median lengths, so each Bone has one fixed length. */
function withConstantBoneLengths(clip: Clip): Clip {
  const lengths = SKELETON_BONES.map((bone) => median(clip.frames.map((f) => boneLength(f, bone))));
  const frames = clip.frames.map((frame): PoseFrame => {
    const joints = { [ROOT_JOINT]: { ...frame.joints[ROOT_JOINT] } } as PoseFrame['joints'];
    SKELETON_BONES.forEach((bone, b) => {
      joints[bone.child] = add(joints[bone.parent], scaleVec(boneDirection(frame, bone), lengths[b]));
    });
    return { joints, hipScreen: { ...frame.hipScreen } };
  });
  return { frames, sources: [...clip.sources] };
}

function expectFinite(frame: PoseFrame): void {
  for (const joint of Object.keys(frame.joints) as JointName[]) {
    const p = frame.joints[joint];
    expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)).toBe(true);
  }
  expect(Number.isFinite(frame.hipScreen.x) && Number.isFinite(frame.hipScreen.y)).toBe(true);
}

function maxJointDifference(a: PoseFrame, b: PoseFrame): number {
  let worst = 0;
  for (const joint of Object.keys(a.joints) as JointName[]) {
    const p = a.joints[joint];
    const q = b.joints[joint];
    worst = Math.max(worst, Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z));
  }
  return worst;
}

function expectIdentity(clip: Clip, blender: Blender, settings: TransitionSettings): void {
  const out = blender.blendClip();
  expect(out.length).toBe(clip.frames.length);
  expect(settings.transitionStart).toBe(settings.bStart);
  out.forEach((frame, i) => {
    expectFinite(frame);
    expect(maxJointDifference(frame, clip.frames[i])).toBeLessThanOrEqual(IDENTITY_TOLERANCE);
  });
}

function expectConstantLengths(blender: Blender): void {
  blender.blendClip().forEach((frame) => {
    expectFinite(frame);
    for (const bone of SKELETON_BONES) {
      const reference = blender.referenceLength(bone);
      expect(Math.abs(boneLength(frame, bone) - reference)).toBeLessThanOrEqual(
        LENGTH_TOLERANCE * reference + 1e-12,
      );
    }
  });
}

/** Settings in the middle of both clips; asserts the Fit_Constraint on the (scaled) clips. */
function settingsFor(a: Clip, b: Clip): TransitionSettings {
  const settings = {
    transitionStart: Math.floor(a.frames.length / 2),
    transitionLength: 20,
    bStart: Math.floor(b.frames.length / 3),
  };
  expect(settings.transitionStart + settings.transitionLength).toBeLessThanOrEqual(a.frames.length);
  expect(settings.bStart + settings.transitionLength).toBeLessThanOrEqual(b.frames.length);
  return settings;
}

const rawA = loadClip(sampleA, 'a.json');
const rawB = loadClip(sampleB, 'b.json');
const constantA = withConstantBoneLengths(rawA);

describe('A-with-A identity (Requirement 8.1)', () => {
  const settings: TransitionSettings = { transitionStart: 60, transitionLength: 20, bStart: 60 };

  it('reproduces Clip A without referenceClip', () => {
    expectIdentity(constantA, new Blender(constantA, constantA, settings), settings);
  });

  it('reproduces Clip A with referenceClip set to the original clip', () => {
    expectIdentity(constantA, new Blender(constantA, constantA, settings, { referenceClip: constantA }), settings);
  });

  it('reproduces Clip A through scaleClip at scale 1, with and without referenceClip', () => {
    const scaledA = scaleClip(constantA, 1);
    const scaledB = scaleClip(constantA, 1);
    expect(scaledA).toBe(constantA);
    expectIdentity(constantA, new Blender(scaledA, scaledB, settings), settings);
    expectIdentity(constantA, new Blender(scaledA, scaledB, settings, { referenceClip: constantA }), settings);
  });
});

describe('constant bone lengths on every Blend_Frame (Requirements 8.2, 8.3, 20.5)', () => {
  it('holds for the unscaled sample pair, with and without referenceClip', () => {
    const settings = settingsFor(rawA, rawB);
    expectConstantLengths(new Blender(rawA, rawB, settings));
    expectConstantLengths(new Blender(rawA, rawB, settings, { referenceClip: rawA }));
  });

  it.each([0.85, 1.15])('holds for the sample pair scaled by %s, with Reference_Lengths from the original Clip A', (s) => {
    const scaledA = scaleClip(rawA, s);
    const scaledB = scaleClip(rawB, s);
    expect(scaledA.frames.length).not.toBe(rawA.frames.length);
    expect(scaledA.sources.length).toBe(scaledA.frames.length);
    scaledA.frames.forEach(expectFinite);
    scaledB.frames.forEach(expectFinite);
    const settings = settingsFor(scaledA, scaledB);
    const blender = new Blender(scaledA, scaledB, settings, { referenceClip: rawA });
    expectConstantLengths(blender);
    const unscaled = new Blender(rawA, rawB, settingsFor(rawA, rawB));
    for (const bone of SKELETON_BONES) {
      expect(blender.referenceLength(bone)).toBe(unscaled.referenceLength(bone));
    }
  });

  it('holds when one scaled clip is blended with the other at a different scale', () => {
    const scaledA = scaleClip(rawA, 0.85);
    const scaledB = scaleClip(rawB, 1.15);
    expectConstantLengths(new Blender(scaledA, scaledB, settingsFor(scaledA, scaledB), { referenceClip: rawA }));
  });

  it('holds for constant-length clips at scales 1, 0.85 and 1.15', () => {
    const constantB = withConstantBoneLengths(rawB);
    for (const s of [1, 0.85, 1.15]) {
      const a = scaleClip(constantA, s);
      const b = scaleClip(constantB, s);
      expectConstantLengths(new Blender(a, b, settingsFor(a, b), { referenceClip: constantA }));
    }
  });
});
