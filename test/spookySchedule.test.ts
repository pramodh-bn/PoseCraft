// Task 9.2: pure tests for the Spooky layer schedule (gothic rock-organ piece in D minor) (Requirement 44.3, 44.9, 44.10, 44.11, 44.16, 32.3).
// The Working_BPM comes from the real estimator on the sample clips. The BPM sweep values are test inputs only.
import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildBeatSchedule, type BeatEvent } from '../src/audio/beatSchedule';
import {
  CHORD_INTERVALS,
  CHORD_ROOTS,
  RIFF_CHORD_PITCH_CLASSES,
  RIFF_HIGH,
  RIFF_LOW,
  SCALE_PITCH_CLASSES,
  bpmFromGrid,
  buildSpookyLayer,
  buildStyledSchedule,
  chordMidi,
  stabMidi,
  HOLD_PITCH_CLASS,
  DARK_PITCH_CLASSES,
  midiToHz,
  isLayerEvent,
  type BeatStyle,
  type LayerEvent,
} from '../src/audio/spookySchedule';
import type { Clip } from '../src/blend/types';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import type { ClipTempoView, TempoEstimate } from '../src/tempo/tempoTypes';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

/** Beat_Jump_Tolerance (Requirement 32): 30 ms. */
const BEAT_JUMP_TOLERANCE_S = 0.03;
/** Requirement 44.9: the shared events agree within 1 ms (they are in fact identical). */
const SAME_TIME_TOLERANCE_S = 0.001;
const TOTAL_SECONDS = 40;
const WINDOW = { startSeconds: 4, endSeconds: 5 };
const STYLES: BeatStyle[] = ['classic', 'spooky'];

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

function view(e: TempoEstimate): ClipTempoView {
  return { source: 'motion estimate', clipBpm: e.bpm, beatTimes: e.beatTimes, confidence: e.confidence };
}

let bpm = 0;
let grid: BeatEvent[] = [];

beforeAll(async () => {
  const estA = await estimateMotionTempo(loadSample(sampleA, 'a.json'));
  const estB = await estimateMotionTempo(loadSample(sampleB, 'b.json'));
  expect(estA).not.toBeNull();
  expect(estB).not.toBeNull();
  const w = selectWorkingBpm(view(estA!), view(estB!), null);
  expect(w.bpm).not.toBeNull();
  bpm = w.bpm!;
  grid = buildBeatSchedule(bpm, estA!.beatTimes, estB!.beatTimes, WINDOW, TOTAL_SECONDS);
});

const times = (events: { kind: string; timeSeconds: number }[], kind: string) =>
  events.filter((e) => e.kind === kind).map((e) => e.timeSeconds);

describe('buildStyledSchedule on the sample pair', () => {
  it('Classic returns exactly the grid', () => {
    expect(buildStyledSchedule('classic', bpm, grid, TOTAL_SECONDS)).toEqual(grid);
  });

  it.each(STYLES)('%s: kick, clap and hi-hat times equal the Classic grid within 1 ms', (style) => {
    const styled = buildStyledSchedule(style, bpm, grid, TOTAL_SECONDS);
    for (const kind of ['kick', 'clap', 'hihat']) {
      const want = times(grid, kind);
      const got = times(styled, kind);
      expect(got.length).toBe(want.length);
      want.forEach((t, i) => expect(Math.abs(got[i] - t)).toBeLessThanOrEqual(SAME_TIME_TOLERANCE_S));
    }
  });

  it.each(STYLES)('%s: no beat jump across the Transition_Window (Requirement 32.1)', (style) => {
    const interval = 60 / bpm;
    const kicks = times(buildStyledSchedule(style, bpm, grid, TOTAL_SECONDS), 'kick');
    expect(kicks.length).toBeGreaterThan(2);
    for (let i = 1; i < kicks.length; i++) {
      expect(Math.abs(kicks[i] - kicks[i - 1] - interval)).toBeLessThanOrEqual(BEAT_JUMP_TOLERANCE_S);
    }
    for (const edge of [WINDOW.startSeconds, WINDOW.endSeconds]) {
      const before = kicks.filter((t) => t < edge);
      const after = kicks.filter((t) => t >= edge);
      expect(Math.abs(after[0] - before[before.length - 1] - interval)).toBeLessThanOrEqual(BEAT_JUMP_TOLERANCE_S);
    }
  });

  it('Spooky is sorted by time and keeps the grid order', () => {
    const styled = buildStyledSchedule('spooky', bpm, grid, TOTAL_SECONDS);
    for (let i = 1; i < styled.length; i++) expect(styled[i].timeSeconds).toBeGreaterThanOrEqual(styled[i - 1].timeSeconds);
    expect(styled.filter((e) => !isLayerEvent(e))).toEqual(grid);
  });

  it('reads the Working_BPM back from the grid', () => {
    expect(bpmFromGrid(grid)).toBeCloseTo(bpm, 9);
    expect(bpmFromGrid([])).toBeNull();
  });
});

describe('buildSpookyLayer', () => {
  it('is identical on repeat calls (Requirement 44.16)', () => {
    const a = buildSpookyLayer(bpm, grid, TOTAL_SECONDS);
    const b = buildSpookyLayer(bpm, grid, TOTAL_SECONDS);
    expect(a.length).toBeGreaterThan(0);
    expect(b).toEqual(a);
  });

  it('holds a 2-bar chord and a crash on every even bar (Dm, Eb, G#dim, Adim) and puts a one-beat stab on every bar start', () => {
    const layer = buildSpookyLayer(bpm, grid, TOTAL_SECONDS);
    const first = times(grid, 'kick')[0];
    const beat = 60 / bpm;
    const bar = 4 * beat;
    const chords = layer.filter((e): e is Extract<LayerEvent, { kind: 'chord' }> => e.kind === 'chord');
    expect(chords.length).toBeGreaterThan(4);
    chords.forEach((e, i) => {
      expect(e.timeSeconds).toBeCloseTo(first + 2 * i * bar, 9);
      expect(e.chord).toBe(i % 4);
      expect(e.durationSeconds).toBeCloseTo(2 * bar, 9);
    });
    const crashes = layer.filter((e) => e.kind === 'crash');
    expect(crashes.map((e) => e.timeSeconds)).toEqual(chords.map((e) => e.timeSeconds));
    const stabs = layer.filter((e): e is Extract<LayerEvent, { kind: 'stab' }> => e.kind === 'stab');
    stabs.forEach((e, i) => {
      expect(e.timeSeconds).toBeCloseTo(first + i * bar, 9);
      expect(e.chord).toBe(Math.floor(i / 2) % 4);
      expect(e.durationSeconds).toBeCloseTo(beat, 9);
    });
    expect(stabs.length).toBe(Math.ceil((TOTAL_SECONDS - first) / bar));
    expect(layer.every((e) => e.timeSeconds < TOTAL_SECONDS)).toBe(true);
  });

  it('chords: Dm, Eb, G#dim, Adim, all tones in the dark D Phrygian dominant / Hungarian set, roots in the bass register', () => {
    expect(CHORD_ROOTS.map((r) => r % 12)).toEqual([2, 3, 8, 9]); // D Eb G# A
    expect(CHORD_INTERVALS.map((iv) => iv[1])).toEqual([3, 4, 3, 3]); // minor, major (Neapolitan), diminished, diminished
    expect(CHORD_INTERVALS[2]).toEqual([0, 3, 6]); // diminished: tritone from the root
    expect(CHORD_INTERVALS[3]).toEqual([0, 3, 6]);
    for (const chord of [0, 1, 2, 3] as const) {
      for (const m of chordMidi(chord)) expect(SCALE_PITCH_CLASSES).toContain(m % 12);
      for (const pc of RIFF_CHORD_PITCH_CLASSES[chord]) expect(chordMidi(chord).map((m) => m % 12)).toContain(pc);
    }
    expect(SCALE_PITCH_CLASSES).toContain(3); // Eb, the flat second
    expect(SCALE_PITCH_CLASSES).toContain(8); // G#, the raised fourth
    expect(midiToHz(CHORD_ROOTS[0])).toBeCloseTo(73.416, 2); // D2
    expect(CHORD_ROOTS.every((r) => r >= 30 && r <= 48)).toBe(true);
  });

  it('stabs are dissonant clusters: every stab holds a minor second or a tritone', () => {
    for (const chord of [0, 1, 2, 3] as const) {
      const notes = stabMidi(chord);
      expect(notes.length).toBeGreaterThan(chordMidi(chord).length);
      const intervals = new Set<number>();
      for (const a of notes) for (const b of notes) intervals.add(Math.abs(a - b) % 12);
      expect(intervals.has(1) || intervals.has(6), `chord ${chord}`).toBe(true);
    }
  });

  it('returns nothing without a usable Working_BPM, kick or length', () => {
    expect(buildSpookyLayer(0, grid, TOTAL_SECONDS)).toEqual([]);
    expect(buildSpookyLayer(Number.NaN, grid, TOTAL_SECONDS)).toEqual([]);
    expect(buildSpookyLayer(bpm, [], TOTAL_SECONDS)).toEqual([]);
    expect(buildSpookyLayer(bpm, grid, 0)).toEqual([]);
  });

  it('property: sorted, in range, deterministic for any tempo and first beat', () => {
    fc.assert(
      fc.property(fc.double({ min: 30, max: 240, noNaN: true }), fc.double({ min: 0, max: 2, noNaN: true }), (b, start) => {
        const g = buildBeatSchedule(b, [start], [], WINDOW, 30);
        const one = buildSpookyLayer(b, g, 30);
        expect(buildSpookyLayer(b, g, 30)).toEqual(one);
        for (let i = 0; i < one.length; i++) {
          expect(one[i].timeSeconds).toBeLessThan(30);
          expect(one[i].timeSeconds).toBeGreaterThanOrEqual(start - 1e-9);
          if (i > 0) expect(one[i].timeSeconds).toBeGreaterThanOrEqual(one[i - 1].timeSeconds);
        }
      }),
      { numRuns: 100 },
    );
  });
});

type Riff = Extract<LayerEvent, { kind: 'riff' }>;
type Bass = Extract<LayerEvent, { kind: 'bass' }>;
const riffOf = (layer: LayerEvent[]) => layer.filter((e): e is Riff => e.kind === 'riff');
const bassOf = (layer: LayerEvent[]) => layer.filter((e): e is Bass => e.kind === 'bass');

describe('organ riff and pumping bass', () => {
  it('riff: every note is in the dark D Phrygian dominant / Hungarian set, in the middle and upper register, and on the sixteenth grid', () => {
    const first = times(grid, 'kick')[0];
    const sixteenth = 15 / bpm;
    const notes = riffOf(buildSpookyLayer(bpm, grid, TOTAL_SECONDS));
    expect(notes.length).toBeGreaterThan(30);
    for (const n of notes) {
      expect(SCALE_PITCH_CLASSES).toContain(n.midi % 12);
      expect(n.midi).toBeGreaterThanOrEqual(RIFF_LOW);
      expect(n.midi).toBeLessThanOrEqual(RIFF_HIGH);
      expect(n.velocity).toBeGreaterThan(0);
      expect(n.velocity).toBeLessThanOrEqual(1);
      expect(n.durationSeconds).toBeGreaterThan(0);
      const k = (n.timeSeconds - first) / sixteenth;
      expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6);
    }
  });

  it('riff: each phrase starts on a high chord tone, creeps chromatically, leaps onto Eb and G#, drops an octave and ends on a held dissonant note', () => {
    const first = times(grid, 'kick')[0];
    const phrase = 16 * (30 / bpm); // 2 bars
    const notes = riffOf(buildSpookyLayer(bpm, grid, 8 * phrase + first));
    const phrases = [0, 1, 2, 3, 4, 5, 6, 7].map((p) =>
      notes.filter((n) => n.timeSeconds >= first + p * phrase - 1e-9 && n.timeSeconds < first + (p + 1) * phrase - 1e-9),
    );
    phrases.forEach((ph, p) => {
      const chord = p % 4;
      expect(ph.length, `phrase ${p} notes`).toBe(17);
      expect(ph[0].timeSeconds).toBeCloseTo(first + p * phrase, 9);
      expect(RIFF_CHORD_PITCH_CLASSES[chord]).toContain(ph[0].midi % 12);
      expect(ph[0].midi).toBeGreaterThanOrEqual(74);
      const steps = ph.slice(1).map((n, i) => n.midi - ph[i].midi);
      expect(steps.filter((s) => s === -12).length, `phrase ${p} octave drops`).toBeGreaterThanOrEqual(2);
      expect(steps.filter((s) => Math.abs(s) === 1).length, `phrase ${p} chromatic creeps`).toBeGreaterThanOrEqual(3);
      const darkLeaps = ph.slice(1).filter((n, i) => Math.abs(n.midi - ph[i].midi) >= 5 && DARK_PITCH_CLASSES.includes(n.midi % 12)).length;
      expect(darkLeaps, `phrase ${p} leaps onto Eb or G#`).toBeGreaterThanOrEqual(2);
      // The dramatic held note: Eb or G#, three eighths long, ending at the next phrase start.
      const last = ph[ph.length - 1];
      expect(last.midi % 12).toBe(HOLD_PITCH_CLASS[chord]);
      expect(last.timeSeconds).toBeCloseTo(first + (p + 13 / 16) * phrase, 9);
      expect(last.durationSeconds).toBeGreaterThan(2.5 * (phrase / 16));
    });
  });

  it('riff: the same notes on every run and at any tempo; it repeats every 8 bars and varies every second cycle', () => {
    const bar = 240 / bpm;
    const make = (b: number, bars: number) => {
      const length = 0.2 + bars * (240 / b);
      const g = buildBeatSchedule(b, [0.2], [], WINDOW, length);
      return riffOf(buildSpookyLayer(b, g, length)).map((n) => n.midi);
    };
    expect(make(bpm, 24)).toEqual(make(bpm, 24));
    expect(make(bpm, 24)).toEqual(make(bpm * 1.7, 24));
    const first = times(grid, 'kick')[0];
    const all = riffOf(buildSpookyLayer(bpm, grid, 24 * bar + first));
    const cycle = (c: number) => all.filter((n) => n.timeSeconds >= first + 8 * c * bar - 1e-9 && n.timeSeconds < first + 8 * (c + 1) * bar - 1e-9).map((n) => n.midi);
    expect(cycle(0).length).toBe(68);
    expect(cycle(2)).toEqual(cycle(0));
    expect(cycle(1)).not.toEqual(cycle(0));
  });

  it('bass: eight eighths per bar on the chord root, root in the bass register on the beat and an octave up off the beat', () => {
    const layer = buildSpookyLayer(bpm, grid, TOTAL_SECONDS);
    const first = times(grid, 'kick')[0];
    const eighth = 30 / bpm;
    const notes = bassOf(layer);
    const bars = Math.floor((TOTAL_SECONDS - first) / (8 * eighth));
    for (let n = 0; n < bars; n++) {
      const root = CHORD_ROOTS[Math.floor(n / 2) % 4];
      for (let k = 0; k < 8; k++) {
        const t = first + (8 * n + k) * eighth;
        const hit = notes.filter((x) => Math.abs(x.timeSeconds - t) < 1e-9);
        expect(hit.length, `bar ${n} eighth ${k}`).toBe(1);
        expect(hit[0].midi).toBe(k % 2 === 0 ? root : root + 12);
        expect(hit[0].durationSeconds).toBeLessThan(eighth);
      }
    }
  });

  it('Spooky keeps the drum grid untouched after adding the layer, and hi-hats sit on every eighth', () => {
    const styled = buildStyledSchedule('spooky', bpm, grid, TOTAL_SECONDS);
    expect(styled.filter((e) => !isLayerEvent(e))).toEqual(grid);
    for (const kind of ['riff', 'bass', 'stab', 'chord', 'crash']) expect(styled.some((e) => e.kind === kind)).toBe(true);
    const hats = times(grid, 'hihat');
    hats.slice(1).forEach((t, i) => expect(t - hats[i]).toBeCloseTo(30 / bpm, 6));
  });
});