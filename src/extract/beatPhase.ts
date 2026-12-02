// Beat_Phase_Term and the beat-aware cut search (stage M1, Requirement 19).
// Pure and deterministic: no DOM, no network.

import { MIN_TRANSITION_LENGTH } from '../blend/constants';
import type { Clip, TransitionSettings } from '../blend/types';
import { POSE_TERM_TOLERANCE } from '../tempo/tempoTypes';
import {
  findCutPoint,
  findCutWithObjective,
  poseTerms,
  searchRanges,
  type CutObjective,
} from './cutPointSearch';

const SAMPLE_RATE = 30;

/** Weight of the beat term as a ratio of the median Pose_Terms (starting value, tuned in M1). */
export const BEAT_WEIGHT_RATIO = 0.5;

/**
 * Whether the beat-aware cut is the default proposal. Set to true in task 2.36:
 * the owner judged the Beat_Aware_Cut better on 3 of 3 pairs (from the numbers,
 * not by watching). See show-me/M1-cut-comparison.md. With no tempo source the
 * Current_Cut is still proposed.
 */
export const BEAT_AWARE_DEFAULT = true;

export const BEAT_TERM_NOT_APPLIED_MESSAGE =
  'Beat term not fully applied because it worsened the pose match.';

/** Beat frames of one Clip, sorted ascending, in that Clip's (scaled) output frames. */
export interface ClipBeats {
  beatFrames: readonly number[];
}

/** Interval in frames of a Working_BPM: 60 * 30 / W. */
export function beatIntervalFrames(workingBpm: number): number {
  return (60 * SAMPLE_RATE) / workingBpm;
}

/**
 * phase(f) = min over beats |f - beat| / (I / 2), clamped to [0, 1], for every
 * frame 0..frameCount-1. Without beats every frame has phase 1.
 */
export function phaseArray(
  frameCount: number,
  beatFrames: readonly number[],
  intervalFrames: number,
): number[] {
  const out = new Array<number>(frameCount).fill(1);
  const half = intervalFrames / 2;
  if (!(half > 0)) return out;
  const beats = [...beatFrames].filter(Number.isFinite).sort((x, y) => x - y);
  if (beats.length === 0) return out;
  let k = 0;
  for (let f = 0; f < frameCount; f++) {
    while (k + 1 < beats.length && Math.abs(beats[k + 1] - f) <= Math.abs(beats[k] - f)) k++;
    out[f] = Math.min(1, Math.max(0, Math.abs(f - beats[k]) / half));
  }
  return out;
}

/** beatPhaseTerm(a, b) = weight * (phaseA(a) + phaseB(b)). */
export function beatPhaseTerm(
  phaseA: readonly number[],
  phaseB: readonly number[],
  weight: number,
  a: number,
  b: number,
): number {
  return weight * (phaseA[a] + phaseB[b]);
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * BEAT_WEIGHT = ratio * median(Pose_Terms over the eligible pairs). The pairs are
 * those of the first search range that has any pair long enough for a transition.
 */
export function beatWeight(clipA: Clip, clipB: Clip, ratio: number = BEAT_WEIGHT_RATIO): number {
  for (const r of searchRanges(clipA, clipB)) {
    const values: number[] = [];
    for (let a = r.aFrom; a < r.aTo; a++) {
      for (let b = r.bFrom; b < r.bTo; b++) {
        if (Math.min(clipA.frames.length - a, clipB.frames.length - b) < MIN_TRANSITION_LENGTH) continue;
        values.push(poseTerms(clipA, clipB, a, b));
      }
    }
    if (values.length > 0) return ratio * median(values);
  }
  return 0;
}

function sameCut(x: TransitionSettings | null, y: TransitionSettings | null): boolean {
  return (
    x !== null &&
    y !== null &&
    x.transitionStart === y.transitionStart &&
    x.transitionLength === y.transitionLength &&
    x.bStart === y.bStart
  );
}

export interface BeatAwareInput {
  /** Beats of Clip A; null when its Tempo_Source is `none`. */
  beatsA: ClipBeats | null;
  /** Beats of Clip B; null when its Tempo_Source is `none`. */
  beatsB: ClipBeats | null;
  /** Working_BPM interval in frames (see `beatIntervalFrames`). */
  intervalFrames: number;
  /** Which cut `proposed` holds. Defaults to BEAT_AWARE_DEFAULT. */
  beatAware?: boolean;
  /** Override of BEAT_WEIGHT_RATIO. */
  weightRatio?: number;
}

/** Numbers the page shows for a cut (19.7). */
export interface CutReport {
  poseTerms: number;
  beatPhaseTerm: number;
  /** Distance of the Transition_Start to the nearest beat of A, in ms. */
  nearestBeatMsA: number;
  /** Distance of the B_Start to the nearest beat of B, in ms. */
  nearestBeatMsB: number;
}

export interface BeatAwareResult {
  /** True when the Beat_Phase_Term was used (both Clips have a Tempo_Source). */
  beatTermActive: boolean;
  currentCut: TransitionSettings | null;
  /** The Beat_Aware_Cut; equals the Current_Cut when the term could not be applied. */
  beatAwareCut: TransitionSettings | null;
  /** The cut to propose: the Beat_Aware_Cut or the Current_Cut by `beatAware`. */
  proposed: TransitionSettings | null;
  /** Set when the Beat_Aware_Cut is the Current_Cut and a better beat term was rejected by the pose tolerance. */
  message: string | null;
  weight: number;
  currentReport: CutReport | null;
  beatAwareReport: CutReport | null;
}

function nearestBeatMs(frame: number, beats: readonly number[]): number {
  let best = Infinity;
  for (const b of beats) best = Math.min(best, Math.abs(frame - b));
  return Number.isFinite(best) ? (best * 1000) / SAMPLE_RATE : Infinity;
}

/**
 * Current_Cut, Beat_Aware_Cut and the proposal (19.1 to 19.5, 19.7).
 * Without beats for both Clips only the Current_Cut exists.
 */
export function findBeatAwareCut(clipA: Clip, clipB: Clip, input: BeatAwareInput): BeatAwareResult {
  const currentCut = findCutPoint(clipA, clipB);
  const wantAware = input.beatAware ?? BEAT_AWARE_DEFAULT;
  const { beatsA, beatsB, intervalFrames } = input;

  const inactive: BeatAwareResult = {
    beatTermActive: false,
    currentCut,
    beatAwareCut: currentCut,
    proposed: currentCut,
    message: null,
    weight: 0,
    currentReport: null,
    beatAwareReport: null,
  };
  if (currentCut === null || beatsA === null || beatsB === null || !(intervalFrames > 0)) {
    return inactive;
  }

  const phaseA = phaseArray(clipA.frames.length, beatsA.beatFrames, intervalFrames);
  const phaseB = phaseArray(clipB.frames.length, beatsB.beatFrames, intervalFrames);
  const weight = beatWeight(clipA, clipB, input.weightRatio);
  const beatTerm = (a: number, b: number): number => beatPhaseTerm(phaseA, phaseB, weight, a, b);

  const p0 = poseTerms(clipA, clipB, currentCut.transitionStart, currentCut.bStart);
  const limit = p0 * (1 + POSE_TERM_TOLERANCE);

  const constrained: CutObjective = (a, b) => {
    const p = poseTerms(clipA, clipB, a, b);
    return p <= limit ? p + beatTerm(a, b) : null;
  };
  const beatAwareCut = findCutWithObjective(clipA, clipB, constrained) ?? currentCut;

  let message: string | null = null;
  if (sameCut(beatAwareCut, currentCut)) {
    const free = findCutWithObjective(
      clipA,
      clipB,
      (a, b) => poseTerms(clipA, clipB, a, b) + beatTerm(a, b),
    );
    if (
      free !== null &&
      beatTerm(free.transitionStart, free.bStart) <
        beatTerm(beatAwareCut.transitionStart, beatAwareCut.bStart)
    ) {
      message = BEAT_TERM_NOT_APPLIED_MESSAGE;
    }
  }

  const report = (c: TransitionSettings): CutReport => ({
    poseTerms: poseTerms(clipA, clipB, c.transitionStart, c.bStart),
    beatPhaseTerm: beatTerm(c.transitionStart, c.bStart),
    nearestBeatMsA: nearestBeatMs(c.transitionStart, beatsA.beatFrames),
    nearestBeatMsB: nearestBeatMs(c.bStart, beatsB.beatFrames),
  });

  return {
    beatTermActive: true,
    currentCut,
    beatAwareCut,
    proposed: wantAware ? beatAwareCut : currentCut,
    message,
    weight,
    currentReport: report(currentCut),
    beatAwareReport: report(beatAwareCut),
  };
}

/** Beats per bar (stated assumption, Requirement 20.3). */
export const BEATS_PER_BAR = 4;

export const NOT_ENOUGH_BEATS_MESSAGE =
  'Not enough beats to cut on a bar boundary; keeping the current cut.';

/**
 * Bar boundaries of a Clip: every 4th beat of its grid, starting at the first
 * beat, rounded to the nearest frame, ascending and without duplicates.
 * Only boundaries that fall on a frame of the Clip are kept.
 */
export function barBoundaries(beatFrames: readonly number[], frameCount: number): number[] {
  const beats = beatFrames.filter(Number.isFinite).sort((x, y) => x - y);
  const out: number[] = [];
  for (let i = 0; i < beats.length; i += BEATS_PER_BAR) {
    const f = Math.round(beats[i]);
    if (f >= 0 && f < frameCount && out[out.length - 1] !== f) out.push(f);
  }
  return out;
}

export interface BarBoundaryResult {
  /** The bar-boundary cut, or `previousCut` when no pair qualifies. */
  cut: TransitionSettings | null;
  /** True when a pair on bar boundaries of both Clips qualified. */
  found: boolean;
  /** "Not enough beats" message when no pair qualified, else null. */
  message: string | null;
}

/**
 * Bar_Boundary_Cut (20.3, 20.4): the Transition_Start is a bar boundary of A and
 * the B_Start a bar boundary of B, scored by Pose_Terms. The Fit_Constraint, the
 * tier logic and the unfilled-boundary rule come from `findCutWithObjective`.
 * When no pair qualifies, `previousCut` is kept and the message is set.
 * Both Clips play at Speed_Scale 1 here, so beat frames are original frames.
 */
export function findBarBoundaryCut(
  clipA: Clip,
  clipB: Clip,
  beatsA: ClipBeats | null,
  beatsB: ClipBeats | null,
  previousCut: TransitionSettings | null,
): BarBoundaryResult {
  const none: BarBoundaryResult = {
    cut: previousCut,
    found: false,
    message: NOT_ENOUGH_BEATS_MESSAGE,
  };
  if (beatsA === null || beatsB === null) return none;
  const barsA = new Set(barBoundaries(beatsA.beatFrames, clipA.frames.length));
  const barsB = new Set(barBoundaries(beatsB.beatFrames, clipB.frames.length));
  if (barsA.size === 0 || barsB.size === 0) return none;

  const cut = findCutWithObjective(clipA, clipB, (a, b) =>
    barsA.has(a) && barsB.has(b) ? poseTerms(clipA, clipB, a, b) : null,
  );
  return cut === null ? none : { cut, found: true, message: null };
}
