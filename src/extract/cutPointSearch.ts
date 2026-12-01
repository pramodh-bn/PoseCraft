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

function score(clipA: Clip, clipB: Clip, a: number, b: number): number {
  const fa = clipA.frames[a];
  const fb = clipB.frames[b];
  const pa = clipA.frames[Math.max(0, a - 1)];
  const pb = clipB.frames[Math.max(0, b - 1)];
  return poseDistance(fa, fb) + SPEED_WEIGHT * speedDistance(pa, fa, pb, fb);
}

function search(
  clipA: Clip,
  clipB: Clip,
  aFrom: number,
  aTo: number,
  bFrom: number,
  bTo: number,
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

      const s = score(clipA, clipB, a, b);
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

/**
 * Proposes Transition_Settings, or null when no valid transition exists.
 * Tiers 1 and 2 run over the Search_Window, then over both whole clips.
 */
export function findCutPoint(clipA: Clip, clipB: Clip): TransitionSettings | null {
  const nA = clipA.frames.length;
  const nB = clipB.frames.length;
  const windowFrames = SEARCH_WINDOW_SECONDS * SAMPLE_RATE;

  const inWindow = search(clipA, clipB, Math.max(0, nA - windowFrames), nA, 0, Math.min(nB, windowFrames));
  if (inWindow) return inWindow;
  if (nA <= windowFrames && nB <= windowFrames) return null;
  return search(clipA, clipB, 0, nA, 0, nB);
}
