import { easeInOut } from './easing';
import type { Vec2, Vec3 } from './geometry';
import type { Clip, TransitionSettings } from './types';

/**
 * Root_Trajectory (Requirements 9.6-9.12, 9.14): hip position per output frame. A blended
 * hip velocity is integrated to P(i), then re-centred: R(i) = P(i) - D * weight(i), where D is
 * the Recentring_Offset, so the hip equals Clip B's after the window. Applied identically (each
 * with its own D) to the world-space hip (the pelvis joint) and the on-screen hip (hipScreen).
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

  // Recentring_Offset D = P(k) - hipB(mapped(k)), k = first output frame after the window.
  // D is constant for every frame at or after k (their velocities are Clip B's), so it can be
  // read at any such frame. When the output ends exactly at the window end (k == outLength),
  // no B frame exists at k, so D is read at the last window frame k - 1 instead. This equals
  // the value obtained by extrapolating Clip B one frame at constant velocity, because the
  // same extrapolated step is added to both P and hipB and cancels.
  const k = start + length;
  const ref = k < outLength ? k : k - 1;
  const offset: Vec = {};
  for (const key of keys) offset[key] = out[ref][key] - b[bStart + (ref - start)][key];

  // R(i) = P(i) - D * w(i), with w = 0 before the window and 1 after it.
  const result: Vec[] = out.map((p, i) => {
    const w = i < start ? 0 : i >= k ? 1 : easeInOut((i - start) / length);
    const r: Vec = {};
    for (const key of keys) r[key] = p[key] - offset[key] * w;
    return r;
  });
  return result as unknown as T[];
}
