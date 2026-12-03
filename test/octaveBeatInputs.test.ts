import { describe, expect, it } from 'vitest';
import type { Clip } from '../src/blend/types';
import { barBoundaries, beatIntervalFrames, findBarBoundaryCut, findBeatAwareCut } from '../src/extract/beatPhase';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import { applyOctave, gridAt } from '../src/tempo/beatGrid';
import { buildBeatInputs } from '../src/tempo/beatInputs';
import type { ClipTempoView } from '../src/tempo/tempoTypes';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const DURATION = 12;
const FRAMES_PER_SECOND = 30; // same as src/blend/timeScale.ts

function view(bpm: number, confidence: number, source: ClipTempoView['source'] = 'audio'): ClipTempoView {
  return { source, clipBpm: bpm, beatTimes: gridAt(0.2, bpm, DURATION), confidence };
}

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

function spacing(frames: readonly number[]): number {
  return frames[1] - frames[0];
}

describe('selectWorkingBpm reports the chosen interpretation', () => {
  it('B /2 is chosen when A (higher Confidence) sets the Working_BPM', () => {
    const w = selectWorkingBpm(view(70, 0.9), view(130, 0.5), null);
    expect(w.bpm).toBeCloseTo(70, 9);
    expect(w.interpretationA).toBe(0);
    expect(w.interpretationB).toBe(-1);
  });

  it('A x2 is chosen when B (higher Confidence) sets the Working_BPM', () => {
    const w = selectWorkingBpm(view(70, 0.5), view(130, 0.9), null);
    expect(w.bpm).toBeCloseTo(130, 9);
    expect(w.interpretationA).toBe(1);
    expect(w.interpretationB).toBe(0);
  });

  it('is 0 for exact matches, manual clips and the no-clip result', () => {
    const exact = selectWorkingBpm(view(100, 0.8), view(102, 0.7), null);
    expect([exact.interpretationA, exact.interpretationB]).toEqual([0, 0]);
    const manual = selectWorkingBpm(view(70, 0.9, 'manual'), view(130, 0.5, 'manual'), null);
    expect([manual.interpretationA, manual.interpretationB]).toEqual([0, 0]);
    const none = selectWorkingBpm(
      { source: 'none', clipBpm: null, beatTimes: [], confidence: null },
      { source: 'none', clipBpm: null, beatTimes: [], confidence: null },
      null,
    );
    expect([none.interpretationA, none.interpretationB]).toEqual([0, 0]);
  });

  it('follows the override like the scales do', () => {
    const w = selectWorkingBpm(view(70, 0.9), view(130, 0.5), 66);
    expect(w.origin).toBe('override');
    expect(w.interpretationA).toBe(0);
    expect(w.interpretationB).toBe(-1);
  });

  it('in the fallback uses the interpretation matching the Working_BPM, else 0', () => {
    // Out of range: 70 and 100 cannot be matched; Working_BPM is A's 70, B has no near value.
    const far = selectWorkingBpm(view(70, 0.9), view(100, 0.5), null);
    expect(far.origin).toBe('fallback');
    expect(far.scaleA).toBe(1);
    expect(far.scaleB).toBe(1);
    expect([far.interpretationA, far.interpretationB]).toEqual([0, 0]);
    // Override 65 is infeasible for A (70 stays within range) but a far override falls back: B 130 /2 = 65 matches.
    const ov = selectWorkingBpm(view(100, 0.9), view(130, 0.5), 65);
    expect(ov.origin).toBe('fallback');
    expect(ov.interpretationB).toBe(-1);
    expect(ov.interpretationA).toBe(0);
  });
});

describe('buildBeatInputs', () => {
  it('B /2: B beats are thinned to twice the spacing and match the working interval', () => {
    const a = view(70, 0.9);
    const b = view(130, 0.5);
    const w = selectWorkingBpm(a, b, null);
    const inputs = buildBeatInputs(a, b, w, w.scaleA, w.scaleB)!;
    const plain = buildBeatInputs(a, b, { ...w, interpretationB: 0 }, w.scaleA, w.scaleB)!;
    expect(spacing(inputs.beatsB.beatFrames)).toBeCloseTo(2 * spacing(plain.beatsB.beatFrames), 9);
    expect(spacing(inputs.beatsB.beatFrames)).toBeCloseTo(inputs.intervalFrames, 6);
    expect(spacing(inputs.beatsA.beatFrames)).toBeCloseTo(inputs.intervalFrames, 6);
    expect(inputs.intervalFrames).toBeCloseTo(beatIntervalFrames(70), 9);
  });

  it('A x2: A beats are doubled and match the working interval', () => {
    const a = view(70, 0.5);
    const b = view(130, 0.9);
    const w = selectWorkingBpm(a, b, null);
    const inputs = buildBeatInputs(a, b, w, w.scaleA, w.scaleB)!;
    const plain = buildBeatInputs(a, b, { ...w, interpretationA: 0 }, w.scaleA, w.scaleB)!;
    expect(inputs.beatsA.beatFrames.length).toBeGreaterThan(plain.beatsA.beatFrames.length);
    expect(spacing(inputs.beatsA.beatFrames)).toBeCloseTo(spacing(plain.beatsA.beatFrames) / 2, 9);
    expect(spacing(inputs.beatsA.beatFrames)).toBeCloseTo(inputs.intervalFrames, 6);
    expect(spacing(inputs.beatsB.beatFrames)).toBeCloseTo(inputs.intervalFrames, 6);
  });

  it('exact matches are unchanged', () => {
    const a = view(100, 0.8);
    const b = view(102, 0.7);
    const w = selectWorkingBpm(a, b, null);
    const inputs = buildBeatInputs(a, b, w, w.scaleA, w.scaleB)!;
    expect(inputs.beatsA.beatFrames).toEqual(a.beatTimes.map((t) => (t * FRAMES_PER_SECOND) / w.scaleA));
    expect(inputs.beatsB.beatFrames).toEqual(b.beatTimes.map((t) => (t * FRAMES_PER_SECOND) / w.scaleB));
  });

  it('returns null without a Tempo_Source or Working_BPM', () => {
    const none: ClipTempoView = { source: 'none', clipBpm: null, beatTimes: [], confidence: null };
    const w = selectWorkingBpm(view(100, 0.8), none, null);
    expect(buildBeatInputs(view(100, 0.8), none, w, 1, 1)).toBeNull();
  });

  it('bar-boundary grid uses the same interpretation', () => {
    const a = view(70, 0.9);
    const b = view(130, 0.5);
    const w = selectWorkingBpm(a, b, null);
    const inputs = buildBeatInputs(a, b, w, w.scaleA, w.scaleB)!;
    const frames = 400;
    const bars = barBoundaries(inputs.beatsB.beatFrames, frames);
    // A bar is 4 working intervals, not 4 original B beats.
    expect(Math.abs(bars[1] - bars[0] - 4 * inputs.intervalFrames)).toBeLessThanOrEqual(1); // frames are rounded
    const wrong = barBoundaries(
      buildBeatInputs(a, b, { ...w, interpretationB: 0 }, w.scaleA, w.scaleB)!.beatsB.beatFrames,
      frames,
    );
    expect(Math.abs(wrong[1] - wrong[0] - 4 * inputs.intervalFrames)).toBeGreaterThan(1);

    const clipA = loadSample(sampleA, 'a.json');
    const clipB = loadSample(sampleB, 'b.json');
    const r = findBarBoundaryCut(clipA, clipB, inputs.beatsA, inputs.beatsB, null);
    if (r.found && r.cut) {
      expect(barBoundaries(inputs.beatsA.beatFrames, clipA.frames.length)).toContain(r.cut.transitionStart);
      expect(barBoundaries(inputs.beatsB.beatFrames, clipB.frames.length)).toContain(r.cut.bStart);
    }
  });
});

describe('selectWorkingBpm interpretation flows into findBeatAwareCut inputs', () => {
  it('searches with B beats thinned by the chosen /2', () => {
    const clipA = loadSample(sampleA, 'a.json');
    const clipB = loadSample(sampleB, 'b.json');
    const a = view(70, 0.9);
    const b = view(130, 0.5);
    const w = selectWorkingBpm(a, b, null);
    expect(w.interpretationB).toBe(-1);
    const inputs = buildBeatInputs(a, b, w, w.scaleA, w.scaleB)!;

    const manualB = applyOctave(b.beatTimes, -1).map((t) => (t * FRAMES_PER_SECOND) / w.scaleB);
    expect(inputs.beatsB.beatFrames).toEqual(manualB);

    const res = findBeatAwareCut(clipA, clipB, { ...inputs, beatAware: true });
    const manual = findBeatAwareCut(clipA, clipB, {
      beatsA: inputs.beatsA,
      beatsB: { beatFrames: manualB },
      intervalFrames: beatIntervalFrames(w.bpm!),
      beatAware: true,
    });
    expect(res.beatTermActive).toBe(true);
    expect(res).toEqual(manual);
    if (res.beatAwareReport) {
      // Every B beat is one working interval from the next, so the nearest beat is within half of it.
      expect(res.beatAwareReport.nearestBeatMsB).toBeLessThanOrEqual(
        (inputs.intervalFrames / 2 / FRAMES_PER_SECOND) * 1000 + 1e-6,
      );
    }
  });
});
