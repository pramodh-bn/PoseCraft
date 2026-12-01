import { easeInOut } from './easing';
import type { Vec2, Vec3 } from './geometry';
import type { Clip, TransitionSettings } from './types';

/**
 * Root_Trajectory (Requirements 9.6-9.12): hip position per output frame, built by
 * integrating a blended hip velocity. Applied identically to the world-space hip
 * (the pelvis joint) and the on-screen hip (hipScreen).
 *
 * Blend_Weight at output frame i is easeInOut((i - transitionStart) / transitionLength),
 * 0 before the Transition_Window and 1 after it. The caller (Blender) is responsible
 * for validating the Fit_Constraint and length bounds.
 */
export function buildRootTrajectory(
  clipA: Clip,
  clipB: Clip,
  settings: TransitionSettings,
): { world: Vec3[]; screen: Vec2[] } {
  const world = integrate<Vec3>(
    clipA.frames.map((f) => f.joints.pelvis),
    clipB.frames.map((f) => f.joints.pelvis),
    settings,
    clipB.frames.length,
  );
  const screen = integrate<Vec2>(
    clipA.frames.map((f) => f.hipScreen),
    clipB.frames.map((f) => f.hipScreen),
    settings,
    clipB.frames.length,
  );
  return { world, screen };
}

type Vec = Record<string, number>;

function integrate<T extends object>(
  hipA: readonly T[],
  hipB: readonly T[],
  settings: TransitionSettings,
  bLength: number,
): T[] {
  const { transitionStart: start, transitionLength: length, bStart } = settings;
  const outLength = start + (bLength - bStart);
  const keys = Object.keys(hipA[0]);
  const a = hipA as readonly Vec[];
  const b = hipB as readonly Vec[];

  const velocity = (hip: readonly Vec[], index: number): Vec => {
    const v: Vec = {};
    for (const k of keys) v[k] = index <= 0 ? 0 : hip[index][k] - hip[index - 1][k];
    return v;
  };

  const out: Vec[] = [];
  for (let i = 0; i < outLength; i++) {
    if (i < start || i === 0) {
      out.push({ ...a[i] });
      continue;
    }
    const prev = out[i - 1];
    const vb = velocity(b, bStart + (i - start));
    let weight = 1;
    let va = vb;
    if (i < start + length) {
      weight = easeInOut((i - start) / length);
      va = velocity(a, i);
    }
    const next: Vec = {};
    for (const k of keys) next[k] = prev[k] + va[k] + (vb[k] - va[k]) * weight;
    out.push(next);
  }
  return out as unknown as T[];
}
