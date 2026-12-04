import {
  add,
  boneDirection,
  boneLength,
  chooseRotationAxis,
  dot,
  rotateDirection,
  scale,
} from './geometry';
import type { Vec3 } from './geometry';
import { ROOT_JOINT, SKELETON_BONES } from './skeleton';
import type { JointName } from './skeleton';
import type { FrameSource, PoseFrame } from './types';

/** Two bone directions closer than 1 degree to opposite are never rotated or averaged (Requirement 49.3). */
const OPPOSITE_MIN_ANGLE = Math.PI - Math.PI / 180;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function isZero(v: Vec3): boolean {
  return v.x === 0 && v.y === 0 && v.z === 0;
}

function clamp01(t: number): number {
  if (!(t > 0)) return 0; // also maps NaN to 0
  return t > 1 ? 1 : t;
}

/**
 * Interpolated_Pose between two Pose_Frames (Requirements 49.2 to 49.5, 49.7, 49.17). Stateless and
 * deterministic: no rotation axis is carried between calls. `t` is clamped to [0, 1]; 0 returns `a`
 * and 1 returns `b` themselves. The root joint and the Hip_Screen_Position are linear. Every other joint is
 * rebuilt from the root, parents first, with each bone direction rotated from `a` to `b` by `t` along the
 * shorter arc and each bone length linear between the two frames.
 */
export function interpolatePose(a: PoseFrame, b: PoseFrame, t: number): PoseFrame {
  const w = clamp01(t);
  if (w === 0) return a;
  if (w === 1) return b;

  const ra = a.joints[ROOT_JOINT];
  const rb = b.joints[ROOT_JOINT];
  const joints = {} as Record<JointName, Vec3>;
  joints[ROOT_JOINT] = { x: lerp(ra.x, rb.x, w), y: lerp(ra.y, rb.y, w), z: lerp(ra.z, rb.z, w) };

  for (const bone of SKELETON_BONES) {
    const dA = boneDirection(a, bone);
    const dB = boneDirection(b, bone);
    let d: Vec3;
    if (isZero(dA)) d = dB;
    else if (isZero(dB)) d = dA;
    else {
      const angle = Math.acos(Math.min(1, Math.max(-1, dot(dA, dB))));
      if (angle >= OPPOSITE_MIN_ANGLE) {
        d = w <= 0.5 ? dA : dB; // the lower frame on a tie
      } else {
        d = rotateDirection(dA, dB, w, chooseRotationAxis(dA, dB, null));
      }
    }
    const len = lerp(boneLength(a, bone), boneLength(b, bone), w);
    joints[bone.child] = add(joints[bone.parent], scale(d, len));
  }

  return {
    joints,
    hipScreen: {
      x: lerp(a.hipScreen.x, b.hipScreen.x, w),
      y: lerp(a.hipScreen.y, b.hipScreen.y, w),
    },
  };
}

/**
 * The pose to draw at a fractional frame `position` of one view (Requirements 49.1, 49.6, 49.8, 49.18).
 * `i0 = floor(position)`, `i1 = min(i0 + 1, n - 1)`, `t = position - i0`; the position is clamped to the
 * frames. At an exact frame the frame itself is returned. When either neighbour is 'unfilled', the nearer
 * neighbour is returned without interpolation (the lower one on a tie) and `unfilled` is true. With
 * `breakIndex` (the Hard_Cut view: the first Clip B frame), `i1 === breakIndex` holds frame `i0`, so
 * nothing blends across the switch.
 */
export function poseAt(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  position: number,
  breakIndex?: number,
): { pose: PoseFrame; unfilled: boolean } {
  const n = frames.length;
  if (n === 0) throw new RangeError('poseAt needs at least one frame');
  const last = n - 1;
  const p = Number.isFinite(position) ? Math.min(Math.max(position, 0), last) : 0;
  const i0 = Math.min(Math.floor(p), last);
  const i1 = Math.min(i0 + 1, last);
  const t = p - i0;
  const unfilledAt = (i: number): boolean => sources[i] === 'unfilled';

  if (t === 0 || i1 === i0 || (breakIndex !== undefined && i1 === breakIndex)) {
    return { pose: frames[i0], unfilled: unfilledAt(i0) };
  }
  if (unfilledAt(i0) || unfilledAt(i1)) {
    const nearer = t <= 0.5 ? i0 : i1;
    return { pose: frames[nearer], unfilled: true };
  }
  return { pose: interpolatePose(frames[i0], frames[i1], t), unfilled: false };
}
