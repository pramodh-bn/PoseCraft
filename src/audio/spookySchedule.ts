// Spooky beat layer schedule (Requirement 44, task 9.2). Pure and deterministic: no Web Audio,
// no DOM, no network, no random input. The tempo is always the Working_BPM passed in.
// The drum grid (kick, clap, hi-hat) comes unchanged from `buildBeatSchedule`, so both beat
// styles share one grid. This module only adds the drone chord and bell events on top of it.
import type { BeatEvent } from './beatSchedule';
import { mulberry32 } from './seededRandom';

/** Beat style of the generated beat. Spooky is the page default, Classic is kept (44.1, 44.2). */
export type BeatStyle = 'spooky' | 'classic';

export type ChordIndex = 0 | 1 | 2 | 3;

export type LayerEvent =
  | { timeSeconds: number; kind: 'chord'; chord: ChordIndex; durationSeconds: number }
  | { timeSeconds: number; kind: 'bell'; chord: ChordIndex }
  /** Music-box note. `velocity` is 0 to 1. */
  | { timeSeconds: number; kind: 'melody'; chord: ChordIndex; midi: number; velocity: number }
  /** Pizzicato bass note on a chord root or fifth. `velocity` is 0 to 1. */
  | { timeSeconds: number; kind: 'pizz'; chord: ChordIndex; midi: number; velocity: number };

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

/** Fixed seed of the music-box melody. The same seed gives the same notes on every run (44.16). */
export const MELODY_SEED = 0x2b0c5eed;
/** A harmonic minor as pitch classes (0 is C): A B C D E F G#. */
export const SCALE_PITCH_CLASSES: readonly number[] = [9, 11, 0, 2, 4, 5, 8];
/** The music box plays between C5 (72) and A6 (93). */
const MELODY_LOW = 72;
const MELODY_HIGH = 93;
const SCALE_NOTES: readonly number[] = (() => {
  const notes: number[] = [];
  for (let m = MELODY_LOW; m <= MELODY_HIGH; m++) if (SCALE_PITCH_CLASSES.includes(m % 12)) notes.push(m);
  return notes;
})();
/**
 * Pitch classes the melody lands on at strong beats, per chord (Am, Dm, Am, Em). Em has no G here:
 * G natural is not in A harmonic minor, so the melody lands on E and B only.
 */
export const MELODY_CHORD_PITCH_CLASSES: readonly (readonly number[])[] = [
  [9, 0, 4],
  [2, 5, 9],
  [9, 0, 4],
  [4, 11],
];
/** Eighth notes in one 2-bar phrase. Eighth 0 and 4 of each bar are the strong beats (beats 1 and 3). */
const EIGHTHS_PER_PHRASE = 16;

/**
 * Music-box melody. One phrase is 2 bars and sits on one chord. Eight bars (four phrases, the whole
 * chord cycle) are generated from one seed, and the seed alternates between two values every cycle,
 * so the tune comes back after 8 bars and varies after 16. Strong beats land on chord tones,
 * other eighths move by scale step, a triplet sometimes replaces two eighths on beat 2 or 4, the
 * second half of bar 2 breathes (eighth 14 is always a rest) and eighth 15 may be a pickup.
 */
function buildMelody(first: number, bar: number, totalLengthSeconds: number): LayerEvent[] {
  const eighth = bar / 8;
  const out: LayerEvent[] = [];
  let rng = mulberry32(MELODY_SEED);
  let prev = SCALE_NOTES.indexOf(81);
  const clamp = (i: number) => Math.max(0, Math.min(SCALE_NOTES.length - 1, i));
  for (let p = 0; ; p++) {
    const start = first + p * 2 * bar;
    if (start >= totalLengthSeconds) break;
    const chord = (p % 4) as ChordIndex;
    if (chord === 0) {
      rng = mulberry32(MELODY_SEED + (Math.floor(p / 4) % 2));
      prev = SCALE_NOTES.indexOf(81);
    }
    const pcs = MELODY_CHORD_PITCH_CLASSES[chord];
    const push = (i: number, offsetEighths: number, velocity: number) => {
      out.push({ timeSeconds: start + (i + offsetEighths) * eighth, kind: 'melody', chord, midi: SCALE_NOTES[prev], velocity });
    };
    let i = 0;
    while (i < EIGHTHS_PER_PHRASE) {
      const strong = i % 8 === 0 || i % 8 === 4;
      if (strong) {
        if (i === 0 || rng() < 0.8) {
          // Nearest chord tones to the last note, mostly the nearest.
          const tones: number[] = [];
          SCALE_NOTES.forEach((m, k) => { if (pcs.includes(m % 12)) tones.push(k); });
          tones.sort((a, b) => Math.abs(a - prev) - Math.abs(b - prev) || a - b);
          prev = tones[Math.floor(rng() * rng() * Math.min(3, tones.length))];
          push(i, 0, i === 0 ? 1 : 0.85);
        }
        i++;
        continue;
      }
      if (i === 14) { i++; continue; } // the breath before the next phrase
      if ((i === 2 || i === 6 || i === 10) && rng() < 0.15) {
        const dir = rng() < 0.5 ? -1 : 1;
        for (let k = 0; k < 3; k++) {
          prev = clamp(prev + dir);
          push(i, (2 * k) / 3, 0.5);
        }
        i += 2;
        continue;
      }
      if (rng() < (i === 15 ? 0.3 : 0.5)) {
        const steps = [-2, -1, -1, 1, 1, 2];
        prev = clamp(prev + steps[Math.floor(rng() * steps.length)]);
        push(i, 0, 0.65);
      }
      i++;
    }
  }
  return out.filter((e) => e.timeSeconds < totalLengthSeconds);
}

/**
 * Pizzicato bass: one note on each beat, chord root on beats 1 and 3, chord fifth on beats 2 and 4.
 * Every second bar of a chord adds a quiet fifth below the root on the "and" of beat 4, which gives
 * the bounce. All notes are on the eighth-note grid.
 */
function buildPizz(first: number, bar: number, totalLengthSeconds: number): LayerEvent[] {
  const beat = bar / 4;
  const out: LayerEvent[] = [];
  for (let n = 0; ; n++) {
    const start = first + n * bar;
    if (start >= totalLengthSeconds) break;
    const chord = (Math.floor(n / 2) % 4) as ChordIndex;
    const root = DRONE_CHORD_ROOTS[chord];
    const notes: [number, number, number][] = [
      [0, root, 1], [1, root + 7, 0.7], [2, root, 0.85], [3, root + 7, 0.7],
    ];
    if (n % 2 === 1) notes.push([3.5, root - 5, 0.55]);
    for (const [b, midi, velocity] of notes) {
      const t = start + b * beat;
      if (t < totalLengthSeconds) out.push({ timeSeconds: t, kind: 'pizz', chord, midi, velocity });
    }
  }
  return out;
}

const KIND_RANK: Record<LayerEvent['kind'], number> = { chord: 0, bell: 1, pizz: 2, melody: 3 };

/**
 * Pad, bell, pizzicato and music-box events for the Spooky beat.
 * `first` is the time of the first kick of `gridEvents`, `bar = 4 * 60 / workingBpm`. Bar n starts
 * at `first + n * bar`. A chord (pad) event sits at every even bar (chord index floor(n / 2) % 4,
 * held for 2 bars). A bell event sits at every bar with n % 4 === 0, on the chord current at that
 * bar. Pizzicato and melody are described above. All come from the Working_BPM alone and a fixed seed.
 * Events at or after `totalLengthSeconds` are dropped. Sorted by time, then chord, bell, pizz, melody.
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
  out.push(...buildPizz(first, bar, totalLengthSeconds), ...buildMelody(first, bar, totalLengthSeconds));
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
  return e.kind === 'chord' || e.kind === 'bell' || e.kind === 'melody' || e.kind === 'pizz';
}
