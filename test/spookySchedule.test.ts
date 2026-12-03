// Task 9.2: pure tests for the Spooky layer schedule (Requirement 44.3, 44.9, 44.10, 44.11, 44.16, 32.3).
// The Working_BPM comes from the real estimator on the sample clips. The BPM sweep values are test inputs only.
import { beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildBeatSchedule, type BeatEvent } from '../src/audio/beatSchedule';
import {
  bpmFromGrid,
  buildSpookyLayer,
  buildStyledSchedule,
  chordMidi,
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

  it('puts a 2-bar chord on every even bar cycling Am, Dm, Am, Em, and a bell on every 4th bar', () => {
    const layer = buildSpookyLayer(bpm, grid, TOTAL_SECONDS);
    const first = times(grid, 'kick')[0];
    const bar = 240 / bpm;
    const chords = layer.filter((e): e is Extract<LayerEvent, { kind: 'chord' }> => e.kind === 'chord');
    chords.forEach((e, i) => {
      expect(e.timeSeconds).toBeCloseTo(first + 2 * i * bar, 9);
      expect(e.chord).toBe(i % 4);
      expect(e.durationSeconds).toBeCloseTo(2 * bar, 9);
    });
    const bells = layer.filter((e) => e.kind === 'bell');
    bells.forEach((e, i) => {
      expect(e.timeSeconds).toBeCloseTo(first + 4 * i * bar, 9);
      expect(e.chord).toBe((2 * i) % 4);
    });
    expect(layer.every((e) => e.timeSeconds < TOTAL_SECONDS)).toBe(true);
  });

  it('uses only chord tones: minor triads, bell two octaves above the drone root', () => {
    for (const chord of [0, 1, 2, 3] as const) {
      const [root, third, fifth] = chordMidi(chord);
      expect([third - root, fifth - root]).toEqual([3, 7]);
    }
    expect(midiToHz(chordMidi(0)[0])).toBeCloseTo(110, 6); // A minor drone root
    expect(midiToHz(chordMidi(0)[0] + 24)).toBeCloseTo(440, 6); // bell on the same root, two octaves up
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
