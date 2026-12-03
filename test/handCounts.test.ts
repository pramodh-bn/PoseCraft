// Tempo accuracy on the sample pair (Requirement 23.2 to 23.4, 23.7, 23.11 to 23.13).
import { describe, expect, it } from 'vitest';
import type { Clip } from '../src/blend/types';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';
import {
  compareBpm, evaluateClip, getCounts, nearestStandardRange, SAMPLE_NAMES,
  type ClipCounts, type SampleName,
} from './handCounts';

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

const SAMPLES: Record<SampleName, string> = { 'a.json': sampleA, 'b.json': sampleB };
const NONE: ClipCounts = { hand: null, provisional: null };

describe('compareBpm and nearestStandardRange', () => {
  it('separates agreement, Octave_Error (with remedy) and disagreement', () => {
    expect(compareBpm(94, 93).kind).toBe('within');
    expect(compareBpm(66.5, 130)).toMatchObject({ kind: 'octave', remedy: 'x2' });
    expect(compareBpm(260, 130)).toMatchObject({ kind: 'octave', remedy: '/2' });
    expect(compareBpm(100, 130).kind).toBe('outside');
  });

  it('names the nearest Standard_Tempo_Range', () => {
    expect(nearestStandardRange(94.5)).toEqual({ label: '85-95', inside: true });
    expect(nearestStandardRange(66.5)).toEqual({ label: '85-95', inside: false });
    expect(nearestStandardRange(133)).toEqual({ label: '120-130', inside: false });
  });
});

describe('evaluateClip', () => {
  it('never fails without a Hand_Count and never counts a provisional agreement as a pass', () => {
    const r = evaluateClip('x', 94.5, { hand: null, provisional: { bpm: 93, range: '85-95' } });
    expect(r.independentPass).toBe(false);
    expect(r.independentFail).toBe(false);
    expect(r.lines.join('\n')).toContain('no Hand_Count supplied');
    expect(r.lines.join('\n')).toContain('estimate agrees with provisional guess (not independent)');
  });

  it('reports an Octave_Error against a Provisional_Count as not independent', () => {
    const r = evaluateClip('x', 66.5, { hand: null, provisional: { bpm: 130, range: '120-130' } });
    expect(r.independentFail).toBe(false);
    expect(r.lines.join('\n')).toContain('Octave_Error against a provisional guess (not independent)');
  });

  it('passes a Hand_Count within tolerance and fails on an Octave_Error with the remedy', () => {
    const hand = (bpm: number): ClipCounts => ({ hand: { bpm, nearestStandardTempo: '85-95', date: '2025-01-01' }, provisional: null });
    expect(evaluateClip('x', 94.5, hand(93)).independentPass).toBe(true);
    const oct = evaluateClip('x', 66.5, hand(133));
    expect(oct.independentPass).toBe(false);
    expect(oct.independentFail).toBe(true);
    expect(oct.lines.join('\n')).toMatch(/Octave_Error.*x2 corrects/);
  });

  it('reports a missing Provisional_Count too', () => {
    expect(evaluateClip('x', 94.5, NONE).independentFail).toBe(false);
  });
});

describe('sample pair tempo accuracy (Requirement 23)', () => {
  for (const name of SAMPLE_NAMES) {
    it(`${name}: Hand_Count within tolerance when supplied, otherwise reported without failing`, async () => {
      const est = await estimateMotionTempo(loadSample(SAMPLES[name], name));
      expect(est).not.toBeNull();
      const report = evaluateClip(name, est!.bpm, getCounts(name));
      console.log(report.lines.join('\n'));
      expect(report.independentFail, report.lines.join('\n')).toBe(false);
      if (getCounts(name).hand === null) expect(report.independentPass).toBe(false);
    });
  }
});
