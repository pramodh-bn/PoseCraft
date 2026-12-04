// Spooky beat layer schedule (Requirement 44, task 9.2): an original dark gothic rock-organ piece in D Phrygian dominant / Hungarian minor.
// Pure and deterministic: no Web Audio, no DOM, no network, no random input. The tempo is always the
// Working_BPM passed in. The drum grid (kick, clap, hi-hat) comes unchanged from `buildBeatSchedule`,
// so both beat styles share one grid. This module only adds the organ, bass and crash events on top.
//
// Everything here is original. The chord pattern and the riff below are not taken from any existing
// piece: the chords are a dark four-chord cycle (Dm, Eb, G#dim, Adim) and the riff is generated from a
// fixed seed on a fixed template of chromatic creeps, leaps onto Eb and G#, and a held note.
import type { BeatEvent } from './beatSchedule';
import { mulberry32 } from './seededRandom';

/** Beat style of the generated beat. Spooky is the page default, Classic is kept (44.1, 44.2). */
export type BeatStyle = 'spooky' | 'classic';

export type ChordIndex = 0 | 1 | 2 | 3;

export type LayerEvent =
  /** Sustained organ chord, held for `durationSeconds` (2 bars). */
  | { timeSeconds: number; kind: 'chord'; chord: ChordIndex; durationSeconds: number }
  /** Short organ chord stab on a bar start, held for `durationSeconds` (one beat). */
  | { timeSeconds: number; kind: 'stab'; chord: ChordIndex; durationSeconds: number }
  /** Organ riff note. `velocity` is 0 to 1. */
  | { timeSeconds: number; kind: 'riff'; chord: ChordIndex; midi: number; velocity: number; durationSeconds: number }
  /** Pumping bass note (organ pedal and synth bass). `velocity` is 0 to 1. */
  | { timeSeconds: number; kind: 'bass'; chord: ChordIndex; midi: number; velocity: number; durationSeconds: number }
  /** Crash cymbal at a phrase start. */
  | { timeSeconds: number; kind: 'crash'; chord: ChordIndex };

/** Anything the Spooky player schedules: the shared drum grid plus the layer. */
export type StyledEvent = BeatEvent | LayerEvent;

/**
 * Chord_Pattern (original, 2 bars per chord, 8 bars per cycle), dark colour around D Phrygian dominant
 * and D Hungarian minor (flat second Eb, raised fourth G#):
 *   Dm (D F A) | Eb (Eb G Bb, the Neapolitan, a half step above) | G#dim (G# B D, the tritone chord)
 *   | Adim (A C Eb: a second diminished chord, no bright major third). Three of the four chords are
 *   minor or diminished, and the only major chord (Eb) is the dark Neapolitan.
 * Each value is the chord root as a MIDI note in the bass register (38 is D2, 73.4 Hz).
 */
export const CHORD_ROOTS: readonly [number, number, number, number] = [38, 39, 44, 45];
/** Semitones above the chord root (in the organ chord register) of the chord tones, per chord. */
export const CHORD_INTERVALS: readonly (readonly number[])[] = [
  [0, 3, 7],
  [0, 4, 7],
  [0, 3, 6],
  [0, 3, 6],
];
/**
 * Extra semitones above the chord root that the bar-start stab adds to the chord: a minor second
 * and/or a tritone, so the stab is a dissonant cluster.
 */
export const STAB_EXTRAS: readonly (readonly number[])[] = [
  [1, 6], // Dm + Eb + G#
  [1, 6], // Eb + E + A
  [1, 11], // G#dim + A + G
  [1, 11], // Adim + Bb + G#
];
/** Beats per bar. The grid is 4 beats to the bar (clap on beats 2 and 4). */
export const BEATS_PER_BAR = 4;
/** Bars per chord and per phrase. */
export const BARS_PER_PHRASE = 2;

export function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Chord tones of one chord as MIDI notes, two octaves above the bass root (the organ chord register). */
export function chordMidi(chord: ChordIndex): number[] {
  const root = CHORD_ROOTS[chord] + 24;
  return CHORD_INTERVALS[chord].map((i) => root + i);
}

/** The chord of a stab: the chord tones plus the dissonant extras (minor second, tritone). */
export function stabMidi(chord: ChordIndex): number[] {
  const root = CHORD_ROOTS[chord] + 24;
  return [...chordMidi(chord), ...STAB_EXTRAS[chord].map((i) => root + i)];
}

/** The MIDI note of the chord root in the bass register. */
export function chordRootMidi(chord: ChordIndex): number {
  return CHORD_ROOTS[chord];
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

/** Fixed seed of the organ riff. The same seed gives the same notes on every run (44.16). */
export const RIFF_SEED = 0x0b5e55ed;
/**
 * The dark pitch set as pitch classes (0 is C): D Eb F G G# A Bb B C C#. It is D Phrygian dominant and
 * D Hungarian minor together (the flat second Eb and the raised fourth G#), plus C for the A diminished chord.
 */
export const SCALE_PITCH_CLASSES: readonly number[] = [2, 3, 5, 7, 8, 9, 10, 11, 1, 0];
/** The two dissonant targets of the riff: Eb (the flat second) and G# (the raised fourth). */
export const DARK_PITCH_CLASSES: readonly number[] = [3, 8];
/** The riff plays between D4 (62) and E6 (88): middle and upper register. */
export const RIFF_LOW = 62;
export const RIFF_HIGH = 88;
/** Anchors that start a drop sit at or above this note (D5), so the octave drop stays above RIFF_LOW. */
const RIFF_HIGH_ANCHOR = 74;
const SCALE_NOTES: readonly number[] = (() => {
  const notes: number[] = [];
  for (let m = RIFF_LOW; m <= RIFF_HIGH; m++) if (SCALE_PITCH_CLASSES.includes(m % 12)) notes.push(m);
  return notes;
})();
const DARK_NOTES: readonly number[] = SCALE_NOTES.filter((m) => DARK_PITCH_CLASSES.includes(m % 12));
/** Pitch classes of the chord tones per chord (Dm, Eb, G#dim, Adim). The riff anchors land on these. */
export const RIFF_CHORD_PITCH_CLASSES: readonly (readonly number[])[] = [
  [2, 5, 9],
  [3, 7, 10],
  [8, 11, 2],
  [9, 0, 3],
];
/** Pitch class of the held note at the end of each phrase: a dissonance against the chord (Eb or G#). */
export const HOLD_PITCH_CLASS: readonly number[] = [3, 8, 3, 8];

/** Eighth notes in one 2-bar phrase. */
const EIGHTHS_PER_PHRASE = 16;

type Role = 'high' | 'anchor' | 'drop' | 'creepUp' | 'creepDown' | 'dark' | 'hold';
/**
 * One phrase of the riff, on the sixteenth grid: [start in eighths, length in eighths, role, velocity].
 * 'high' and 'anchor' are chord tones (high is D5 or above), 'drop' is the previous note one octave
 * down, 'creepUp' and 'creepDown' move one semitone (two when the semitone is outside the dark set),
 * 'dark' is a sudden leap (5 to 19 semitones) onto Eb or G#, and 'hold' is the long dissonant note
 * that ends the phrase (3 eighths, up to the next phrase start).
 */
const RIFF_TEMPLATE: readonly (readonly [number, number, Role, number])[] = [
  [0, 1.5, 'high', 1],
  [2, 0.5, 'drop', 0.85],
  [2.5, 0.5, 'creepUp', 0.7],
  [3, 0.5, 'creepUp', 0.75],
  [3.5, 1, 'dark', 0.95],
  [4.5, 1.5, 'anchor', 0.9],
  [6, 0.5, 'creepDown', 0.7],
  [6.5, 0.5, 'creepDown', 0.75],
  [7, 1, 'creepDown', 0.8],
  [8, 1.5, 'high', 1],
  [9.5, 0.5, 'drop', 0.85],
  [10, 0.5, 'creepUp', 0.7],
  [10.5, 0.5, 'creepUp', 0.75],
  [11, 1, 'dark', 0.95],
  [12, 0.5, 'creepDown', 0.7],
  [12.5, 0.5, 'creepDown', 0.75],
  [13, 3, 'hold', 1],
];

/**
 * Organ riff. One phrase is 2 bars and sits on one chord. Eight bars (four phrases, the whole chord
 * cycle) come from one seed, and the seed alternates between two values every cycle, so the riff
 * comes back after 8 bars and varies after 16. Each phrase has octave drops, chromatic creeps
 * toward the dissonant notes, sudden leaps onto Eb and G#, and ends on a long held dissonant note.
 */
function buildRiff(first: number, bar: number, totalLengthSeconds: number): LayerEvent[] {
  const eighth = bar / 8;
  const out: LayerEvent[] = [];
  let rng = mulberry32(RIFF_SEED);
  let prev = 74;
  for (let p = 0; ; p++) {
    const start = first + p * BARS_PER_PHRASE * bar;
    if (start >= totalLengthSeconds) break;
    const chord = (p % 4) as ChordIndex;
    if (chord === 0) {
      rng = mulberry32(RIFF_SEED + (Math.floor(p / 4) % 2));
      prev = 74;
    }
    const pcs = RIFF_CHORD_PITCH_CLASSES[chord];
    const push = (at: number, length: number, midi: number, velocity: number) => {
      out.push({ timeSeconds: start + at * eighth, kind: 'riff', chord, midi, velocity, durationSeconds: length * eighth * 0.92 });
    };
    const pick = (candidates: readonly number[], far: number): number => {
      const wide = candidates.filter((m) => Math.abs(m - prev) >= far && Math.abs(m - prev) <= 19);
      const pool = wide.length > 0 ? wide : candidates.filter((m) => m !== prev);
      return pool[Math.floor(rng() * pool.length)];
    };
    /** One semitone in `dir`, one more when that lands outside the dark set. Reverses at the register edge. */
    const creep = (dir: 1 | -1): number => {
      const step = (d: number) => {
        let m = prev + d;
        if (!SCALE_PITCH_CLASSES.includes(m % 12)) m += d;
        return m;
      };
      const m = step(dir);
      return m >= RIFF_LOW && m <= RIFF_HIGH ? m : step(-dir);
    };
    for (const [at, length, role, velocity] of RIFF_TEMPLATE) {
      let midi: number;
      if (role === 'drop') midi = prev - 12;
      else if (role === 'creepUp') midi = creep(1);
      else if (role === 'creepDown') midi = creep(-1);
      else if (role === 'dark') midi = pick(DARK_NOTES, 5);
      else if (role === 'hold') midi = pick(DARK_NOTES.filter((m) => m % 12 === HOLD_PITCH_CLASS[chord] && m >= RIFF_HIGH_ANCHOR), 3);
      else {
        const tones = SCALE_NOTES.filter((m) => pcs.includes(m % 12) && (role !== 'high' || m >= RIFF_HIGH_ANCHOR));
        midi = pick(tones, 5);
      }
      prev = midi;
      push(at, length, midi, velocity);
    }
  }
  return out.filter((e) => e.timeSeconds < totalLengthSeconds);
}

/**
 * Pumping bass: eight eighth notes per bar on the chord root, the root in the bass register on every
 * on-beat eighth and the root one octave up on every off-beat eighth.
 */
function buildBass(first: number, bar: number, totalLengthSeconds: number): LayerEvent[] {
  const eighth = bar / 8;
  const out: LayerEvent[] = [];
  for (let n = 0; ; n++) {
    const start = first + n * bar;
    if (start >= totalLengthSeconds) break;
    const chord = (Math.floor(n / BARS_PER_PHRASE) % 4) as ChordIndex;
    const root = CHORD_ROOTS[chord];
    for (let k = 0; k < 8; k++) {
      const t = start + k * eighth;
      if (t >= totalLengthSeconds) break;
      const low = k % 2 === 0;
      out.push({
        timeSeconds: t, kind: 'bass', chord, midi: low ? root : root + 12, velocity: low ? 1 : 0.55, durationSeconds: eighth * 0.85,
      });
    }
  }
  return out;
}

const KIND_RANK: Record<LayerEvent['kind'], number> = { chord: 0, crash: 1, stab: 2, bass: 3, riff: 4 };

/**
 * Organ, bass and crash events for the Spooky beat.
 * `first` is the time of the first kick of `gridEvents`, `bar = 4 * 60 / workingBpm`. Bar n starts
 * at `first + n * bar`. A sustained chord and a crash sit at every even bar (chord index
 * floor(n / 2) % 4, held for 2 bars). A chord stab sits at every bar start, held for one beat. The
 * bass and the riff are described above. All come from the Working_BPM alone and a fixed seed.
 * Events at or after `totalLengthSeconds` are dropped. Sorted by time, then chord, crash, stab, bass, riff.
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
  const beat = 60 / workingBpm;
  const bar = BEATS_PER_BAR * beat;
  const out: LayerEvent[] = [];
  for (let n = 0; ; n++) {
    const t = first + n * bar;
    if (t >= totalLengthSeconds) break;
    const chord = (Math.floor(n / BARS_PER_PHRASE) % 4) as ChordIndex;
    out.push({ timeSeconds: t, kind: 'stab', chord, durationSeconds: beat });
    if (n % BARS_PER_PHRASE === 0) {
      out.push({ timeSeconds: t, kind: 'chord', chord, durationSeconds: BARS_PER_PHRASE * bar });
      out.push({ timeSeconds: t, kind: 'crash', chord });
    }
  }
  out.push(...buildBass(first, bar, totalLengthSeconds), ...buildRiff(first, bar, totalLengthSeconds));
  return out
    .map((e, k) => ({ e, k }))
    .sort((a, b) => a.e.timeSeconds - b.e.timeSeconds || KIND_RANK[a.e.kind] - KIND_RANK[b.e.kind] || a.k - b.k)
    .map((x) => x.e);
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
  return e.kind === 'chord' || e.kind === 'stab' || e.kind === 'riff' || e.kind === 'bass' || e.kind === 'crash';
}
