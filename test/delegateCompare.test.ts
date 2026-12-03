import { describe, expect, it } from 'vitest';
import {
  compareLandmarkSets, withinGpuTolerance, type FrameLandmarks,
} from '../src/extract/delegateCompare';

const frame = (dx: number, dy: number, dz: number): FrameLandmarks => ({
  image: Array.from({ length: 33 }, () => ({ x: 0.5 + dx, y: 0.5 + dy })),
  world: Array.from({ length: 33 }, () => ({ x: dx, y: dy, z: dz })),
});

describe('compareLandmarkSets', () => {
  it('reports zero difference for identical sets', () => {
    const r = compareLandmarkSets([frame(0, 0, 0)], [frame(0, 0, 0)]);
    expect(r).toEqual({ comparedFrames: 1, mean2d: 0, p95_2d: 0, meanWorld: 0 });
    expect(withinGpuTolerance(r)).toBe(true);
  });

  it('measures a synthetic offset', () => {
    const r = compareLandmarkSets([frame(0.003, 0.004, 0.012)], [frame(0, 0, 0)]);
    expect(r.mean2d).toBeCloseTo(0.005, 10);
    expect(r.p95_2d).toBeCloseTo(0.005, 10);
    expect(r.meanWorld).toBeCloseTo(Math.hypot(0.003, 0.004, 0.012), 10);
    expect(withinGpuTolerance(r)).toBe(true);
  });

  it('skips frames where either delegate has no pose', () => {
    const r = compareLandmarkSets([frame(0, 0, 0), null, frame(0.3, 0, 0)], [frame(0, 0, 0), frame(0, 0, 0), null]);
    expect(r.comparedFrames).toBe(1);
    expect(r.mean2d).toBe(0);
  });

  it('fails each tolerance separately', () => {
    const base = { comparedFrames: 1, mean2d: 0.01, p95_2d: 0.03, meanWorld: 0.03 };
    expect(withinGpuTolerance(base)).toBe(true);
    expect(withinGpuTolerance({ ...base, mean2d: 0.0101 })).toBe(false);
    expect(withinGpuTolerance({ ...base, p95_2d: 0.0301 })).toBe(false);
    expect(withinGpuTolerance({ ...base, meanWorld: 0.0301 })).toBe(false);
  });

  it('catches a tail of large differences with the 95th percentile', () => {
    const gpu = Array.from({ length: 20 }, (_, i) => frame(i < 4 ? 0.1 : 0, 0, 0));
    const cpu = Array.from({ length: 20 }, () => frame(0, 0, 0));
    const r = compareLandmarkSets(gpu, cpu);
    expect(r.mean2d).toBeCloseTo(0.02, 10);
    expect(r.p95_2d).toBeCloseTo(0.1, 10);
    expect(withinGpuTolerance(r)).toBe(false);
  });
});
