// Spooky beat layer schedule (Requirement 44, task 9.2). Pure and deterministic: no Web Audio,
// no DOM, no network, no random input. The tempo is always the Working_BPM passed in.
// The drum grid (kick, clap, hi-hat) comes unchanged from `buildBeatSchedule`, so both beat
// styles share one grid. This module only adds the drone chord and bell events on top of it.
import type { BeatEvent } from './beatSchedule';

/** Beat style of the generated beat. Spooky is the page default, Classic is kept (44.1, 44.2). */
export type BeatStyle = 'spooky' | 'classic';

export type ChordIndex = 0 | 1 | 2 | 3;

export type LayerEvent =
  | { timeSeconds: number; kind: 'chord'; chord: ChordIndex; durationSeconds: number }
  | { timeSeconds: number; kind: 'bell'; chord: ChordIndex };

/** Anything the Spooky player schedules: the shared drum grid plus the layer. */
export type StyledEvent = BeatEvent | LayerEvent;

/**
 * Drone_Chord_Pattern (Open Question 19): A minor, D minor, A minor, E minor. Each value is the
 * root as a MIDI note (45 is A2, 110 Hz). Every chord is a minor triad: root, +3, +7 semitones.
 */
export const DRONE_CHORD_ROOTS: readonly [number, number, number, number] = [45, 50, 45, 52];
export const MINOR_TRIAD: readonly [number, number, number] = [0, 3, 7];
/** Beats per bar. The grid is 4 beats to the bar (clap on beats 2 and 4). */
export const BEATS_PER_BAR = 4;

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Chord tones of one chord: root, third, fifth as MIDI notes. */
export function chordMidi(chord: ChordIndex): [number, number, number] {
  const root = DRONE_CHORD_ROOTS[chord];
  return [root + MINOR_TRIAD[0], root + MINOR_TRIAD[1], root + MINOR_TRIAD[2]];
}

/** The MIDI note of the chord root, which is the drone root and the bell root two octaves down. */
export function chordRootMidi(chord: ChordIndex): number {
  return DRONE_CHORD_ROOTS[chord];
}

function firstKick(grid: BeatEvent[]): number | null {
  let best: number | null = null;
  for (const e of grid) {
    if (e.kind === 'kick' && Number.isFinite(e.timeSeconds) && (best === null || e.timeSeconds < best)) best = e.timeSeconds;
  }
  return best;
}

/**
 * Working_BPM implied by a grid: 60 over the gap of the first two regular kicks. The grid is built
 * from the Working_BPM, so this reads the tempo back and invents none. Null with fewer than 2 kicks.
 */
export function bpmFromGrid(grid: BeatEvent[]): number | null {
  const kicks: number[] = [];
  for (const e of grid) {
    if (e.kind === 'kick') kicks.push(e.timeSeconds);
    if (kicks.length === 2) break;
  }
  if (kicks.length < 2) return null;
  const gap = kicks[1] - kicks[0];
  return gap > 0 && Number.isFinite(gap) ? 60 / gap : null;
}

/**
 * Chord and bell events for the Spooky beat.
 * `first` is the time of the first kick of `gridEvents`, `bar = 4 * 60 / workingBpm`. Bar n starts
 * at `first + n * bar`. A chord event sits at every even bar (chord index floor(n / 2) % 4, held
 * for 2 bars). A bell event sits at every bar with n % 4 === 0, on the chord current at that bar.
 * Events at or after `totalLengthSeconds` are dropped. Sorted by time, chord before bell.
 */
export function buildSpookyLayer(
  workingBpm: number,
  gridEvents: BeatEvent[],
  totalLengthSeconds: number,
): LayerEvent[] {
  if (!Number.isFinite(workingBpm) || workingBpm <= 0) return [];
  if (!Number.isFinite(totalLengthSeconds) || totalLengthSeconds <= 0) return [];
  const first = firstKick(gridEvents);
  if (first === null) return [];
  const bar = (BEATS_PER_BAR * 60) / workingBpm;
  const out: LayerEvent[] = [];
  for (let n = 0; ; n++) {
    const t = first + n * bar;
    if (t >= totalLengthSeconds) break;
    if (n % 2 !== 0) continue;
    const chord = (Math.floor(n / 2) % 4) as ChordIndex;
    out.push({ timeSeconds: t, kind: 'chord', chord, durationSeconds: 2 * bar });
    if (n % 4 === 0) out.push({ timeSeconds: t, kind: 'bell', chord });
  }
  return out;
}

/**
 * Classic: the grid as given (same array contents). Spooky: the grid plus the layer, sorted by
 * time. On equal times the grid events keep their order and come first.
 */
export function buildStyledSchedule(
  style: BeatStyle,
  workingBpm: number,
  gridEvents: BeatEvent[],
  totalLengthSeconds: number,
): StyledEvent[] {
  if (style === 'classic') return gridEvents.slice();
  const layer = buildSpookyLayer(workingBpm, gridEvents, totalLengthSeconds);
  const merged: StyledEvent[] = [];
  let g = 0;
  let l = 0;
  while (g < gridEvents.length || l < layer.length) {
    if (l >= layer.length || (g < gridEvents.length && gridEvents[g].timeSeconds <= layer[l].timeSeconds)) merged.push(gridEvents[g++]);
    else merged.push(layer[l++]);
  }
  return merged;
}

/** True for the Spooky-only events. */
export function isLayerEvent(e: StyledEvent): e is LayerEvent {
  return e.kind === 'chord' || e.kind === 'bell';
}
