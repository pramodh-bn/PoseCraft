// Beat grids, x2 and /2 derivation, and beat offset (stage M1).
// Pure and deterministic: no DOM, no network, no built-in BPM. Every BPM comes
// from the caller (motion estimate, audio detection or the user).

import { BEAT_OFFSET_LIMIT_MS, MANUAL_BPM_MAX, MANUAL_BPM_MIN } from './tempoTypes';

/**
 * Regular grid in clip time: start, start + 60/bpm, ... while the time is not
 * past `durationSeconds` (the clip length, in the same clip time as `start`).
 * Returns [] for a non-finite or non-positive bpm, a non-finite start, or when
 * start is beyond the duration.
 */
export function gridAt(startSeconds: number, bpm: number, durationSeconds: number): number[] {
  if (!Number.isFinite(startSeconds) || !Number.isFinite(bpm) || !Number.isFinite(durationSeconds)) return [];
  if (bpm <= 0) return [];
  const period = 60 / bpm;
  const out: number[] = [];
  // Multiply instead of accumulating so the grid does not drift.
  for (let i = 0; ; i++) {
    const t = startSeconds + i * period;
    if (t > durationSeconds) break;
    out.push(t);
  }
  return out;
}

/**
 * Derives the beat times for octave exponent k from the base beat times.
 * k > 0: insert the midpoint between each pair of beats, k times, and add one
 *   beat a half-interval after the last beat each time (the beat count doubles).
 * k < 0: keep every 2^|k|-th beat, starting at the first.
 * k = 0 returns a copy. Always derive from the base estimate (never from a
 * previous view), so x2 then /2 returns the original beat times exactly.
 */
export function applyOctave(beatTimes: readonly number[], k: number): number[] {
  if (!Number.isInteger(k)) return beatTimes.slice();
  if (k === 0) return beatTimes.slice();
  if (k < 0) {
    const step = 2 ** -k;
    const out: number[] = [];
    for (let i = 0; i < beatTimes.length; i += step) out.push(beatTimes[i]);
    return out;
  }
  let cur = beatTimes.slice();
  for (let n = 0; n < k; n++) {
    // One beat gives no interval, so nothing can be inserted.
    if (cur.length < 2) return cur;
    const next: number[] = [];
    for (let i = 0; i < cur.length - 1; i++) {
      next.push(cur[i], (cur[i] + cur[i + 1]) / 2);
    }
    const last = cur[cur.length - 1];
    const prev = cur[cur.length - 2];
    next.push(last, last + (last - prev) / 2);
    cur = next;
  }
  return cur;
}

/** Base bpm * 2^k. */
export function octaveBpm(baseBpm: number, k: number): number {
  return baseBpm * 2 ** k;
}

export interface OctaveStepResult {
  /** The exponent after the press (unchanged when rejected). */
  k: number;
  /** True when the step would put the BPM outside 40..240. */
  rejected: boolean;
}

/**
 * x2 is delta +1 and /2 is delta -1. A step that would put base * 2^k outside
 * MANUAL_BPM_MIN..MANUAL_BPM_MAX is rejected and k is kept.
 */
export function stepOctave(baseBpm: number, k: number, delta: 1 | -1): OctaveStepResult {
  const nextK = k + delta;
  const bpm = octaveBpm(baseBpm, nextK);
  if (!Number.isFinite(bpm) || bpm < MANUAL_BPM_MIN || bpm > MANUAL_BPM_MAX) {
    return { k, rejected: true };
  }
  return { k: nextK, rejected: false };
}

/**
 * Adds offsetMs / 1000 to every time. Used for beat times and Accent_Points.
 * The offset is clamped to -BEAT_OFFSET_LIMIT_MS..BEAT_OFFSET_LIMIT_MS; a
 * non-finite offset counts as 0.
 */
export function applyOffset(times: readonly number[], offsetMs: number): number[] {
  const ms = Number.isFinite(offsetMs)
    ? Math.min(BEAT_OFFSET_LIMIT_MS, Math.max(-BEAT_OFFSET_LIMIT_MS, offsetMs))
    : 0;
  const shift = ms / 1000;
  return times.map((t) => t + shift);
}

/**
 * Start time of a manual grid. It starts at the estimate's first beat when one
 * exists, else at the first Accent_Point, else at 0.
 */
export function manualGridStart(
  beatTimes: readonly number[] | null | undefined,
  accentPoints: readonly number[] | null | undefined,
): number {
  if (beatTimes && beatTimes.length > 0) return beatTimes[0];
  if (accentPoints && accentPoints.length > 0) return accentPoints[0];
  return 0;
}

/** Manual grid at `bpm` over the clip, started per `manualGridStart`. */
export function manualGrid(
  bpm: number,
  durationSeconds: number,
  beatTimes?: readonly number[] | null,
  accentPoints?: readonly number[] | null,
): number[] {
  return gridAt(manualGridStart(beatTimes, accentPoints), bpm, durationSeconds);
}
