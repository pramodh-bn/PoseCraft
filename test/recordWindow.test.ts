import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  centredRecordWindow,
  fromHereRecordWindow,
  recordWindowGradient,
} from '../src/share/recordWindow';

describe('centredRecordWindow (45.1, 45.2, 45.7, 45.8)', () => {
  it('uses the whole timeline from 0 when it is not longer than 20 s, including exactly 20 s', () => {
    const w = centredRecordWindow(20, 8, 11);
    expect([w.startSeconds, w.endSeconds]).toEqual([0, 20]);
    const s = centredRecordWindow(7.3, 3, 4);
    expect([s.startSeconds, s.endSeconds]).toEqual([0, 7.3]);
  });
  it('centres on the Transition_Start for a long timeline', () => {
    const w = centredRecordWindow(60, 30, 34);
    expect([w.startSeconds, w.endSeconds]).toEqual([20, 40]);
    expect(w.beforeCutSeconds).toBe(10);
    expect(w.afterTransitionSeconds).toBe(6);
  });
  it('cut near the start: starts at 0 with a shorter share of Clip A', () => {
    const w = centredRecordWindow(60, 4, 7);
    expect([w.startSeconds, w.endSeconds]).toEqual([0, 20]);
    expect(w.beforeCutSeconds).toBe(4);
  });
  it('cut near the end: ends at the timeline end with a shorter share of Clip B', () => {
    const w = centredRecordWindow(60, 55, 58);
    expect([w.startSeconds, w.endSeconds]).toEqual([45, 60]);
    expect(w.afterTransitionSeconds).toBe(2);
  });

  it('property: at most 20 s, inside the timeline, 10 s before the cut when room allows', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0.1, max: 200, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 10, noNaN: true }),
        (out, f, len) => {
          const ts = f * out;
          const w = centredRecordWindow(out, ts, Math.min(out, ts + len));
          expect(w.endSeconds - w.startSeconds).toBeLessThanOrEqual(20 + 1e-9);
          expect(w.startSeconds).toBeGreaterThanOrEqual(0);
          expect(w.endSeconds).toBeLessThanOrEqual(out + 1e-9);
          if (out > 20 && ts >= 10 && ts <= out - 10) {
            expect(ts - w.startSeconds).toBeCloseTo(10, 9);
            expect(w.endSeconds - ts).toBeCloseTo(10, 9);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('fromHereRecordWindow (46.2, 46.4)', () => {
  it('starts at the position and ends 20 s later', () => {
    const { window: w, tooShort } = fromHereRecordWindow(60, 12.5);
    expect([w.startSeconds, w.endSeconds]).toEqual([12.5, 32.5]);
    expect(tooShort).toBe(false);
  });
  it('is cut at the timeline end', () => {
    const { window: w } = fromHereRecordWindow(30, 25);
    expect(w.endSeconds).toBe(30);
  });
  it('tooShort below 1 s, not at exactly 1 s', () => {
    expect(fromHereRecordWindow(30, 29.5).tooShort).toBe(true);
    expect(fromHereRecordWindow(30, 30).tooShort).toBe(true);
    expect(fromHereRecordWindow(30, 29).tooShort).toBe(false);
  });
});

describe('recordWindowGradient', () => {
  it('paints a bottom band from 25% to 75% on fixed inputs', () => {
    const g = recordWindowGradient(
      { startSeconds: 10, endSeconds: 30, beforeCutSeconds: 0, afterTransitionSeconds: 0 },
      40,
      'red',
    );
    expect(g).toBe(
      'linear-gradient(to right, transparent 0%, transparent 25.000%, red 25.000%, red 75.000%, transparent 75.000%, transparent 100%) bottom / 100% 4px no-repeat',
    );
  });
  it('returns none for an empty timeline', () => {
    expect(recordWindowGradient({ startSeconds: 0, endSeconds: 0, beforeCutSeconds: 0, afterTransitionSeconds: 0 }, 0)).toBe('none');
  });
});
