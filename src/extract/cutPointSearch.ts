import { MAX_TRANSITION_LENGTH, MIN_TRANSITION_LENGTH } from '../blend/constants';
import { length, sub } from '../blend/geometry';
import type { JointName } from '../blend/skeleton';
import { ROOT_JOINT } from '../blend/skeleton';
import type { Clip, PoseFrame, TransitionSettings } from '../blend/types';

export const SEARCH_WINDOW_SECONDS = 2;
export const DEFAULT_TRANSITION_LENGTH = 30;

const SAMPLE_RATE = 30;
const FRAME_INTERVAL = 1 / SAMPLE_RATE;
const SPEED_WEIGHT = 1.0;

/** Fit_Constraint: the whole Transition_Window lies inside both clips. */
export function satisfiesFitConstraint(
  settings: TransitionSettings,
  clipA: Clip,
  clipB: Clip,
): boolean {
  const { transitionStart, transitionLength, bStart } = settings;
  return (
    transitionStart + transitionLength <= clipA.frames.length &&
    bStart + transitionLength <= clipB.frames.length
  );
}

function jointNames(frame: PoseFrame): JointName[] {
  return Object.keys(frame.joints) as JointName[];
}

/** Pelvis-relative mean joint distance between two frames. */
export function poseDistance(a: PoseFrame, b: PoseFrame): number {
  const names = jointNames(a);
  if (names.length === 0) return 0;
  const pa = a.joints[ROOT_JOINT];
  const pb = b.joints[ROOT_JOINT];
  let total = 0;
  for (const j of names) {
    total += length(sub(sub(a.joints[j], pa), sub(b.joints[j], pb)));
  }
  return total / names.length;
}

/** Mean pelvis-relative joint speed of `frame` relative to `prev`. */
function frameSpeed(prev: PoseFrame, frame: PoseFrame): number {
  const names = jointNames(frame);
  if (names.length === 0) return 0;
  const pp = prev.joints[ROOT_JOINT];
  const pf = frame.joints[ROOT_JOINT];
  let total = 0;
  for (const j of names) {
    total += length(sub(sub(frame.joints[j], pf), sub(prev.joints[j], pp)));
  }
  return total / names.length / FRAME_INTERVAL;
}

/** Absolute difference of mean per-joint speed (pelvis-relative) at frame a vs frame b. */
export function speedDistance(
  aPrev: PoseFrame,
  a: PoseFrame,
  bPrev: PoseFrame,
  b: PoseFrame,
): number {
  return Math.abs(frameSpeed(aPrev, a) - frameSpeed(bPrev, b));
}

/** True iff the four boundary frames of the Transition_Window are not 'unfilled'. */
export function boundaryFramesFilled(
  settings: TransitionSettings,
  clipA: Clip,
  clipB: Clip,
): boolean {
  const { transitionStart: a, transitionLength: len, bStart: b } = settings;
  return (
    clipA.sources[a] !== 'unfilled' &&
    clipA.sources[a + len - 1] !== 'unfilled' &&
    clipB.sources[b] !== 'unfilled' &&
    clipB.sources[b + len - 1] !== 'unfilled'
  );
}

/** Pose_Terms of the pair (a, b): pose distance plus speed distance. */
export function poseTerms(clipA: Clip, clipB: Clip, a: number, b: number): number {
  const fa = clipA.frames[a];
  const fb = clipB.frames[b];
  const pa = clipA.frames[Math.max(0, a - 1)];
  const pb = clipB.frames[Math.max(0, b - 1)];
  return poseDistance(fa, fb) + SPEED_WEIGHT * speedDistance(pa, fa, pb, fb);
}

/** Score of a pair, or null when the pair is not eligible. */
export type CutObjective = (a: number, b: number) => number | null;

function search(
  clipA: Clip,
  clipB: Clip,
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
  objective: CutObjective,
): TransitionSettings | null {
  let best1: TransitionSettings | null = null;
  let best1Score = Infinity;
  let best2: TransitionSettings | null = null;
  let best2Score = Infinity;

  for (let a = aFrom; a < aTo; a++) {
    for (let b = bFrom; b < bTo; b++) {
      const maxLen = Math.min(
        MAX_TRANSITION_LENGTH,
        clipA.frames.length - a,
        clipB.frames.length - b,
      );
      if (maxLen < MIN_TRANSITION_LENGTH) continue;

      const tier1 =
        maxLen >= DEFAULT_TRANSITION_LENGTH
          ? { transitionStart: a, transitionLength: DEFAULT_TRANSITION_LENGTH, bStart: b }
          : null;
      const tier1Ok = tier1 !== null && boundaryFramesFilled(tier1, clipA, clipB);

      if (!tier1Ok && best1 !== null) continue;

      const s = objective(a, b);
      if (s === null) continue;
      if (tier1Ok) {
        if (s < best1Score) {
          best1Score = s;
          best1 = tier1;
        }
        continue;
      }
      if (best1 !== null || s >= best2Score) continue;
      for (
        let len = Math.min(DEFAULT_TRANSITION_LENGTH - 1, maxLen);
        len >= MIN_TRANSITION_LENGTH;
        len--
      ) {
        const cand = { transitionStart: a, transitionLength: len, bStart: b };
        if (boundaryFramesFilled(cand, clipA, clipB)) {
          best2Score = s;
          best2 = cand;
          break;
        }
      }
    }
  }
  return best1 ?? best2;
}

/** Frame ranges `[aFrom, aTo) x [bFrom, bTo)` the search visits, in order. */
export interface PairRange {
  aFrom: number;
  aTo: number;
  bFrom: number;
  bTo: number;
}

/** The Search_Window range, then the whole-clips range (only when the window is smaller). */
export function searchRanges(clipA: Clip, clipB: Clip): PairRange[] {
  const nA = clipA.frames.length;
  const nB = clipB.frames.length;
  const windowFrames = SEARCH_WINDOW_SECONDS * SAMPLE_RATE;
  const ranges: PairRange[] = [
    { aFrom: Math.max(0, nA - windowFrames), aTo: nA, bFrom: 0, bTo: Math.min(nB, windowFrames) },
  ];
  if (!(nA <= windowFrames && nB <= windowFrames)) {
    ranges.push({ aFrom: 0, aTo: nA, bFrom: 0, bTo: nB });
  }
  return ranges;
}

/**
 * Tiered search with a caller-supplied objective. Tiers 1 and 2 run over the
 * Search_Window, then over both whole clips. The Fit_Constraint, the
 * unfilled-boundary rule and the length bounds apply whatever the objective is.
 */
export function findCutWithObjective(
  clipA: Clip,
  clipB: Clip,
  objective: CutObjective,
): TransitionSettings | null {
  for (const r of searchRanges(clipA, clipB)) {
    const found = search(clipA, clipB, r.aFrom, r.aTo, r.bFrom, r.bTo, objective);
    if (found) return found;
  }
  return null;
}

/**
 * Proposes Transition_Settings, or null when no valid transition exists.
 * Pose-only objective (the Current_Cut).
 */
export function findCutPoint(clipA: Clip, clipB: Clip): TransitionSettings | null {
  return findCutWithObjective(clipA, clipB, (a, b) => poseTerms(clipA, clipB, a, b));
}
