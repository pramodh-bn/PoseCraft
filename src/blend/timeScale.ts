import { SPEED_SCALE_MAX, SPEED_SCALE_MIN } from '../tempo/tempoTypes';
import type { Vec3 } from './geometry';
import type { JointName } from './skeleton';
import type { Clip, FrameSource, PoseFrame } from './types';

/** Sample_Rate of every Clip, in frames per second. */
const FRAMES_PER_SECOND = 30;

/** Distance from a whole source index under which a resampled frame still counts as detected. */
const DETECTED_SNAP = 0.25;

/**
 * Returns the scale to apply. A value outside the Speed_Scale_Range (or not a
 * finite number) falls back to 1, so no Clip is ever scaled outside 0.85 to 1.15.
 */
function effectiveScale(s: number): number {
  return Number.isFinite(s) && s >= SPEED_SCALE_MIN && s <= SPEED_SCALE_MAX ? s : 1;
}

function lerp(a: number, b: number, f: number): number {
  return a + (b - a) * f;
}

function lerpVec3(a: Vec3, b: Vec3, f: number): Vec3 {
  return { x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f), z: lerp(a.z, b.z, f) };
}

function lerpFrame(a: PoseFrame, b: PoseFrame, f: number): PoseFrame {
  const joints = {} as Record<JointName, Vec3>;
  for (const joint of Object.keys(a.joints) as JointName[]) {
    joints[joint] = lerpVec3(a.joints[joint], b.joints[joint], f);
  }
  return {
    joints,
    hipScreen: {
      x: lerp(a.hipScreen.x, b.hipScreen.x, f),
      y: lerp(a.hipScreen.y, b.hipScreen.y, f),
    },
  };
}

/**
 * Resamples a Clip in time by the Speed_Scale `s` (playback-speed factor:
 * s = 1.1 gives fewer frames). Returns the same object when `s === 1`, and also
 * when `s` is outside the Speed_Scale_Range.
 */
export function scaleClip(clip: Clip, s: number): Clip {
  const scale = effectiveScale(s);
  if (scale === 1) return clip;

  const n = clip.frames.length;
  if (n === 0) return clip;

  const count = Math.floor((n - 1) / scale) + 1;
  const frames: PoseFrame[] = [];
  const sources: FrameSource[] = [];
  for (let k = 0; k < count; k++) {
    const p = k * scale;
    const i0 = Math.min(Math.floor(p), n - 1);
    const i1 = Math.min(i0 + 1, n - 1);
    const f = p - i0;
    frames.push(lerpFrame(clip.frames[i0], clip.frames[i1], f));

    const s0 = clip.sources[i0];
    const s1 = clip.sources[i1];
    if (s0 === 'unfilled' || s1 === 'unfilled') {
      sources.push('unfilled');
    } else if (s0 === 'detected' && s1 === 'detected' && Math.abs(p - Math.round(p)) < DETECTED_SNAP) {
      sources.push('detected');
    } else {
      sources.push('interpolated');
    }
  }
  return { frames, sources };
}

/** Maps beat or accent times in source seconds to (fractional) frame indices of the scaled Clip. */
export function toOutputFrames(times: readonly number[], s: number): number[] {
  const scale = effectiveScale(s);
  return times.map((t) => (t * FRAMES_PER_SECOND) / scale);
}
