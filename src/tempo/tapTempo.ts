// Tap tempo, BPM field validation and Working_BPM_Override helpers
// (stage M1, Requirements 16 and 17.4/17.7). Pure TypeScript: no DOM, no
// network, no clock. The caller passes the time of each tap.

import { MANUAL_BPM_MAX, MANUAL_BPM_MIN } from './tempoTypes';

/** A pause longer than this many ms resets the tap sequence (16.3). */
export const TAP_RESET_MS = 3000;
/** Number of taps needed before a BPM is produced (16.2). */
export const TAP_MIN_COUNT = 4;

/** Field name used in messages when the caller gives none. */
export const DEFAULT_BPM_FIELD_NAME = 'BPM field';

export interface TapState {
  /** Tap times in ms since the last reset, ascending. */
  taps: readonly number[];
  /**
   * BPM from the taps, rounded to one decimal. Null with fewer than 4 taps,
   * or when the value lies outside 40 to 240 (see `message`).
   */
  bpm: number | null;
  /** Set when 4 or more taps gave a BPM outside 40 to 240 (16.7, 16.5). */
  message: string | null;
}

export const INITIAL_TAP_STATE: TapState = { taps: [], bpm: null, message: null };

export type BpmParseResult = { ok: true; bpm: number } | { ok: false; message: string };

export function bpmRangeMessage(fieldName: string = DEFAULT_BPM_FIELD_NAME): string {
  return `${fieldName} must be a number from ${MANUAL_BPM_MIN} to ${MANUAL_BPM_MAX} BPM.`;
}

export function isManualBpmInRange(bpm: number): boolean {
  return Number.isFinite(bpm) && bpm >= MANUAL_BPM_MIN && bpm <= MANUAL_BPM_MAX;
}

function roundOneDecimal(x: number): number {
  return Math.round(x * 10) / 10;
}

/**
 * Registers one tap at `nowMs`. A tap more than 3000 ms after the previous one
 * (or earlier than it) starts a new sequence. With at least 4 taps the BPM is
 * 60 / mean interval, rounded to one decimal. The input state is not changed.
 */
export function tap(
  state: TapState,
  nowMs: number,
  fieldName: string = DEFAULT_BPM_FIELD_NAME,
): TapState {
  if (!Number.isFinite(nowMs)) return state;
  const prev = state.taps.length > 0 ? state.taps[state.taps.length - 1] : null;
  const restart = prev !== null && (nowMs - prev > TAP_RESET_MS || nowMs < prev);
  const taps = restart || prev === null ? [nowMs] : [...state.taps, nowMs];

  if (taps.length < TAP_MIN_COUNT) return { taps, bpm: null, message: null };

  const meanIntervalMs = (taps[taps.length - 1] - taps[0]) / (taps.length - 1);
  if (!(meanIntervalMs > 0)) return { taps, bpm: null, message: bpmRangeMessage(fieldName) };

  const bpm = roundOneDecimal(60000 / meanIntervalMs);
  if (!isManualBpmInRange(bpm)) return { taps, bpm: null, message: bpmRangeMessage(fieldName) };
  return { taps, bpm, message: null };
}

const NUMBER_PATTERN = /^[+-]?(\d+\.?\d*|\.\d+)$/;

/**
 * Validates text typed into a BPM field (16.4, 16.5). Rejects text that is not
 * a plain decimal number and values outside 40 to 240. The message names the
 * field and the range.
 */
export function parseBpmField(
  text: string,
  fieldName: string = DEFAULT_BPM_FIELD_NAME,
): BpmParseResult {
  const trimmed = text.trim();
  const value = NUMBER_PATTERN.test(trimmed) ? Number(trimmed) : NaN;
  if (!isManualBpmInRange(value)) return { ok: false, message: bpmRangeMessage(fieldName) };
  return { ok: true, bpm: value };
}

function scaleOverride(
  overrideBpm: number,
  factor: 2 | 0.5,
  fieldName: string,
): BpmParseResult {
  const next = overrideBpm * factor;
  if (!isManualBpmInRange(next)) return { ok: false, message: bpmRangeMessage(fieldName) };
  return { ok: true, bpm: next };
}

/** Pair-level x2 on the Working_BPM_Override (17.7). On failure keep the old value. */
export function doubleOverride(
  overrideBpm: number,
  fieldName: string = DEFAULT_BPM_FIELD_NAME,
): BpmParseResult {
  return scaleOverride(overrideBpm, 2, fieldName);
}

/** Pair-level /2 on the Working_BPM_Override (17.7). On failure keep the old value. */
export function halveOverride(
  overrideBpm: number,
  fieldName: string = DEFAULT_BPM_FIELD_NAME,
): BpmParseResult {
  return scaleOverride(overrideBpm, 0.5, fieldName);
}

/** Reset to automatic (16.8): removes the Working_BPM_Override. */
export function resetOverride(): null {
  return null;
}
