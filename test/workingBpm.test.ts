import { describe, expect, it } from 'vitest';
import type { Clip } from '../src/blend/types';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import {
  SPEED_SCALE_MAX,
  SPEED_SCALE_MIN,
  type ClipTempoView,
  type TempoSourceName,
} from '../src/tempo/tempoTypes';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

function view(
  clipBpm: number | null,
  confidence: number | null,
  source: TempoSourceName = 'motion estimate',
): ClipTempoView {
  return { source: clipBpm === null ? 'none' : source, clipBpm, beatTimes: [], confidence };
}

const NONE = view(null, null);

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

describe('selectWorkingBpm on the sample pair (regression guard)', () => {
  it('falls back to the higher-Confidence Clip with both scales 1 and a warning', async () => {
    const estA = await estimateMotionTempo(loadSample(sampleA, 'a.json'));
    const estB = await estimateMotionTempo(loadSample(sampleB, 'b.json'));
    expect(estA).not.toBeNull();
    expect(estB).not.toBeNull();
    // Precondition of the documented fallback: A is the higher-Confidence Clip.
    expect(estA!.confidence).toBeGreaterThan(estB!.confidence);

    const w = selectWorkingBpm(
      view(estA!.bpm, estA!.confidence),
      view(estB!.bpm, estB!.confidence),
      null,
    );

    expect(w.origin).toBe('fallback');
    expect(w.bpm).toBe(estA!.bpm);
    expect(w.bpm).toBeCloseTo(66.5, 0);
    expect(w.fallbackReason).toBe('higher-confidence-clip');
    expect(w.fallbackClip).toBe('A');
    expect(w.derivedFrom).toBe('A');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.warning).toBe('out-of-range');
    expect(w.computedScaleA).toBeCloseTo(1, 6);
    expect(w.computedScaleB).toBeCloseTo(1.4, 1); // candidate 133 against B at about 95
    expect(w.offerBarBoundaryCut).toBe(true);
  });
});

describe('selectWorkingBpm with feasible pairs', () => {
  it('gives that BPM with both scales 1 when the Clip_BPM values are equal', () => {
    const w = selectWorkingBpm(view(100, 0.8), view(100, 0.6), null);
    expect(w.bpm).toBe(100);
    expect(w.origin).toBe('auto');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.totalScaling).toBe(0);
    expect(w.derivedFrom).toBe('both');
    expect(w.warning).toBeNull();
    expect(w.offerBarBoundaryCut).toBe(false);
  });

  it('prefers the higher-Confidence Clip when totals tie', () => {
    const w = selectWorkingBpm(view(100, 0.8), view(110, 0.6), null);
    expect(w.bpm).toBe(100);
    expect(w.derivedFrom).toBe('A');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBeCloseTo(100 / 110, 9);

    const swapped = selectWorkingBpm(view(100, 0.6), view(110, 0.8), null);
    expect(swapped.bpm).toBe(110);
    expect(swapped.derivedFrom).toBe('B');
    expect(swapped.scaleA).toBeCloseTo(1.1, 9);
    expect(swapped.scaleB).toBe(1);
  });

  it('prefers Clip A when Confidence is equal', () => {
    const w = selectWorkingBpm(view(100, 0.7), view(110, 0.7), null);
    expect(w.bpm).toBe(100);
    expect(w.derivedFrom).toBe('A');
  });

  it('keeps scales inside the Speed_Scale_Range', () => {
    const w = selectWorkingBpm(view(100, 0.7), view(112, 0.7), null);
    for (const s of [w.scaleA, w.scaleB]) {
      expect(s).toBeGreaterThanOrEqual(SPEED_SCALE_MIN);
      expect(s).toBeLessThanOrEqual(SPEED_SCALE_MAX);
    }
  });
});

describe('selectWorkingBpm with Octave_Alternatives', () => {
  it('matches 70 and 140 at the shared value with both scales 1', () => {
    const w = selectWorkingBpm(view(70, 0.7), view(140, 0.7), null);
    expect(w.bpm).toBe(70);
    expect(w.origin).toBe('auto');
    expect(w.derivedFrom).toBe('both');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
  });

  it('uses an alternative of B to make 70 and 130 feasible', () => {
    const w = selectWorkingBpm(view(70, 0.9), view(130, 0.5), null);
    expect(w.origin).toBe('auto');
    expect(w.bpm).toBe(70);
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBeCloseTo(70 / 65, 9); // B's half-tempo alternative
  });

  it('prefers an exact value over an alternative when Confidence ties', () => {
    // Candidates 140 (A alternative) and 130 (B exact, manual) have equal totals.
    const w = selectWorkingBpm(view(70, 0.5), view(130, 0.5, 'manual'), null);
    expect(w.bpm).toBe(130);
    expect(w.derivedFrom).toBe('B');
    expect(w.scaleA).toBeCloseTo(130 / 140, 9);
    expect(w.scaleB).toBe(1);
  });

  it('prefers Clip A over Clip B when Confidence and exactness tie', () => {
    const w = selectWorkingBpm(view(70, 0.7), view(130, 0.7), null);
    expect(w.bpm).toBe(70);
    expect(w.derivedFrom).toBe('A');
  });
});

describe('selectWorkingBpm with manual Clips', () => {
  it('offers no Octave_Alternatives, so 70 and 130 manual Clips fall back', () => {
    const w = selectWorkingBpm(view(70, null, 'manual'), view(130, null, 'manual'), null);
    expect(w.origin).toBe('fallback');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.bpm).toBe(70);
    expect(w.fallbackReason).toBe('higher-confidence-clip');
    expect(w.fallbackClip).toBe('A'); // equal Confidence picks A
    expect(w.computedScaleA).toBeCloseTo(1, 9);
    expect(w.computedScaleB).toBeCloseTo(70 / 130, 9);
    expect(w.offerBarBoundaryCut).toBe(true);
  });

  it('falls back to the higher-Confidence Clip when B has the higher Confidence', () => {
    const w = selectWorkingBpm(view(70, 0.4), view(130, 0.9), null);
    // Motion Clips could be matched through alternatives, so use manual views with Confidence set.
    expect(w.origin).toBe('auto');
    const m = selectWorkingBpm(view(70, 0.4, 'manual'), view(130, 0.9, 'manual'), null);
    expect(m.origin).toBe('fallback');
    expect(m.bpm).toBe(130);
    expect(m.fallbackClip).toBe('B');
    expect(m.derivedFrom).toBe('B');
  });
});

describe('selectWorkingBpm with an override', () => {
  it('uses an override inside the range with its scales', () => {
    const w = selectWorkingBpm(view(100, 0.7, 'manual'), view(110, 0.7, 'manual'), 105);
    expect(w.origin).toBe('override');
    expect(w.bpm).toBe(105);
    expect(w.derivedFrom).toBe('user');
    expect(w.scaleA).toBeCloseTo(1.05, 9);
    expect(w.scaleB).toBeCloseTo(105 / 110, 9);
    expect(w.warning).toBeNull();
  });

  it('keeps an override outside the range, resets the scales and reports the computed ones', () => {
    const w = selectWorkingBpm(view(100, 0.7, 'manual'), view(110, 0.7, 'manual'), 150);
    expect(w.origin).toBe('fallback');
    expect(w.bpm).toBe(150);
    expect(w.fallbackReason).toBe('override');
    expect(w.fallbackClip).toBeNull();
    expect(w.derivedFrom).toBe('user');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.warning).toBe('out-of-range');
    expect(w.computedScaleA).toBeCloseTo(1.5, 9);
    expect(w.computedScaleB).toBeCloseTo(150 / 110, 9);
    expect(w.offerBarBoundaryCut).toBe(true);
  });

  it('applies an override when no Clip has a tempo', () => {
    const w = selectWorkingBpm(NONE, NONE, 120);
    expect(w.origin).toBe('override');
    expect(w.bpm).toBe(120);
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
  });
});

describe('selectWorkingBpm with one or no Clip', () => {
  it('uses the only Clip_BPM, with scales 1, when only A has a tempo', () => {
    const w = selectWorkingBpm(view(90, 0.6), NONE, null);
    expect(w.origin).toBe('single-clip');
    expect(w.bpm).toBe(90);
    expect(w.derivedFrom).toBe('A');
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.warning).toBeNull();
  });

  it('uses the only Clip_BPM when only B has a tempo', () => {
    const w = selectWorkingBpm(NONE, view(85, 0.6), null);
    expect(w.origin).toBe('single-clip');
    expect(w.bpm).toBe(85);
    expect(w.derivedFrom).toBe('B');
  });

  it('gives no Working_BPM when neither Clip has a tempo', () => {
    const w = selectWorkingBpm(NONE, NONE, null);
    expect(w.origin).toBe('none');
    expect(w.bpm).toBeNull();
    expect(w.scaleA).toBe(1);
    expect(w.scaleB).toBe(1);
    expect(w.warning).toBeNull();
    expect(w.offerBarBoundaryCut).toBe(false);
  });
});
