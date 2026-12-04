import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { ANALYSIS_LENGTH_SECONDS, MIN_CLIP_SECONDS, trimWindow, type TrimInfo } from '../src/extract/trimWindow';

const ok = (r: ReturnType<typeof trimWindow>): TrimInfo => {
  if ('rejected' in r) throw new Error(r.rejected);
  return r;
};

describe('trimWindow', () => {
  it('uses the named constants', () => {
    expect(ANALYSIS_LENGTH_SECONDS).toBe(15);
    expect(MIN_CLIP_SECONDS).toBe(3);
  });

  it('rejects a source under 3 s for both roles', () => {
    for (const role of ['A', 'B'] as const) {
      expect(trimWindow(role, 2.1)).toHaveProperty('rejected');
      expect(trimWindow(role, NaN)).toHaveProperty('rejected');
    }
  });

  it('leaves a clip at or under 15 s unchanged', () => {
    for (const role of ['A', 'B'] as const) {
      expect(trimWindow(role, 9.1)).toEqual({ startSeconds: 0, endSeconds: 9.1, sourceSeconds: 9.1, trimmed: false });
      expect(trimWindow(role, 15)).toEqual({ startSeconds: 0, endSeconds: 15, sourceSeconds: 15, trimmed: false });
      expect(trimWindow(role, 3)).toMatchObject({ trimmed: false, startSeconds: 0, endSeconds: 3 });
    }
  });

  it('keeps the last 15 s of Clip A and the first 15 s of Clip B', () => {
    expect(trimWindow('A', 56.2)).toEqual({ startSeconds: 56.2 - 15, endSeconds: 56.2, sourceSeconds: 56.2, trimmed: true });
    expect(trimWindow('B', 56.2)).toEqual({ startSeconds: 0, endSeconds: 15, sourceSeconds: 56.2, trimmed: true });
  });

  it('property: window is inside the source and never longer than 15 s', () => {
    fc.assert(fc.property(
      fc.constantFrom('A' as const, 'B' as const),
      fc.double({ min: 3, max: 3600, noNaN: true }),
      (role, src) => {
        const w = ok(trimWindow(role, src));
        expect(w.startSeconds).toBeGreaterThanOrEqual(0);
        expect(w.endSeconds).toBeLessThanOrEqual(src + 1e-9);
        expect(w.endSeconds - w.startSeconds).toBeLessThanOrEqual(15 + 1e-9);
        expect(w.trimmed).toBe(src > 15);
        if (!w.trimmed) expect(w.endSeconds - w.startSeconds).toBe(src);
      },
    ), { numRuns: 100 });
  });
});
