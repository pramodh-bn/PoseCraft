import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CAPTURE_RATES, canvasCaptureProbe, chooseCaptureRate } from '../src/share/captureRate';

describe('chooseCaptureRate (49.11, 49.12)', () => {
  it('candidates are 60, 30, 25, 20, 15', () => {
    expect([...CAPTURE_RATES]).toEqual([60, 30, 25, 20, 15]);
  });
  it('prefers 60 and falls back to the highest accepted rate', () => {
    expect(chooseCaptureRate(() => true)).toBe(60);
    expect(chooseCaptureRate((r) => r <= 25)).toBe(25);
  });
  it('returns null when none works, and treats a throwing probe as refused', () => {
    expect(chooseCaptureRate(() => false)).toBeNull();
    expect(chooseCaptureRate((r) => { if (r > 20) throw new Error('no'); return true; })).toBe(20);
  });
  it('property: first accepted candidate in order, null for the empty subset', () => {
    fc.assert(
      fc.property(fc.subarray([...CAPTURE_RATES]), (accepted) => {
        const expected = CAPTURE_RATES.find((r) => accepted.includes(r)) ?? null;
        expect(chooseCaptureRate((r) => accepted.includes(r))).toBe(expected);
      }),
      { numRuns: 100 },
    );
  });
  it('canvas probe needs a video track and stops it', () => {
    let stopped = 0;
    const canvas = {
      captureStream: (fps: number) => ({ getVideoTracks: () => (fps > 30 ? [] : [{ stop: () => { stopped++; } }]) }),
    };
    expect(chooseCaptureRate(canvasCaptureProbe(canvas))).toBe(30);
    expect(stopped).toBe(1);
  });
});
