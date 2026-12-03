// Example tests for the clip audio crossfade (Requirements 10.3, 29, 30; Cut-4).
import { describe, expect, it } from 'vitest';
import {
  createCrossfadePlayer,
  crossfadeGains,
  crossfadeGainsAt,
  crossfadePosition,
  crossfadeRates,
  gainCurve,
  sourceOffsetSeconds,
} from '../src/audio/crossfade';

const WINDOW = { startSeconds: 2, endSeconds: 4 };

describe('crossfade gain law', () => {
  it('has the equal-power endpoints', () => {
    expect(crossfadeGains(0)).toEqual({ gainA: 1, gainB: 0 });
    expect(crossfadeGains(1)).toEqual({ gainA: 0, gainB: 1 });
  });

  it('keeps gainA² + gainB² within 0.9 to 1.1 at every 30 fps frame of the window', () => {
    const frames = Math.round((WINDOW.endSeconds - WINDOW.startSeconds) * 30);
    for (let f = 0; f <= frames; f++) {
      const { gainA, gainB } = crossfadeGainsAt(WINDOW.startSeconds + f / 30, WINDOW);
      const power = gainA * gainA + gainB * gainB;
      expect(power).toBeGreaterThanOrEqual(0.9);
      expect(power).toBeLessThanOrEqual(1.1);
    }
  });

  it('is monotonic: A never rises and B never falls', () => {
    let prev = crossfadeGains(0);
    for (let k = 1; k <= 200; k++) {
      const g = crossfadeGains(k / 200);
      expect(g.gainA).toBeLessThanOrEqual(prev.gainA);
      expect(g.gainB).toBeGreaterThanOrEqual(prev.gainB);
      prev = g;
    }
  });

  it('plays A alone before the window and B alone after it', () => {
    expect(crossfadeGainsAt(0, WINDOW)).toEqual({ gainA: 1, gainB: 0 });
    expect(crossfadeGainsAt(1.99, WINDOW)).toEqual({ gainA: 1, gainB: 0 });
    expect(crossfadeGainsAt(4.01, WINDOW)).toEqual({ gainA: 0, gainB: 1 });
    expect(crossfadeGainsAt(100, WINDOW)).toEqual({ gainA: 0, gainB: 1 });
  });

  it('switches at once for a zero-length window', () => {
    const w = { startSeconds: 3, endSeconds: 3 };
    expect(crossfadePosition(2.9, w)).toBe(0);
    expect(crossfadePosition(3, w)).toBe(1);
    expect(crossfadeGainsAt(2.9, w)).toEqual({ gainA: 1, gainB: 0 });
    expect(crossfadeGainsAt(3.1, w)).toEqual({ gainA: 0, gainB: 1 });
  });

  it('clamps out-of-range and non-finite positions', () => {
    expect(crossfadeGains(-1)).toEqual({ gainA: 1, gainB: 0 });
    expect(crossfadeGains(2)).toEqual({ gainA: 0, gainB: 1 });
    expect(crossfadeGains(Number.NaN)).toEqual({ gainA: 1, gainB: 0 });
  });
});

describe('crossfade rates', () => {
  it('equal the Speed_Scale values when in range', () => {
    expect(crossfadeRates({ scaleA: 0.9, scaleB: 1.1, warning: null })).toEqual({ rateA: 0.9, rateB: 1.1 });
    expect(crossfadeRates({ scaleA: 0.85, scaleB: 1.15, warning: null })).toEqual({ rateA: 0.85, rateB: 1.15 });
  });

  it('are both 1 under the out-of-range warning', () => {
    expect(crossfadeRates({ scaleA: 0.9, scaleB: 1.1, warning: 'out-of-range' })).toEqual({ rateA: 1, rateB: 1 });
  });

  it('force 1 for a scale outside 0.85 to 1.15 or not finite', () => {
    expect(crossfadeRates({ scaleA: 0.8, scaleB: 1.1, warning: null })).toEqual({ rateA: 1, rateB: 1.1 });
    expect(crossfadeRates({ scaleA: 1.0, scaleB: 1.3, warning: null })).toEqual({ rateA: 1, rateB: 1 });
    expect(crossfadeRates({ scaleA: Number.NaN, scaleB: 1.05, warning: null })).toEqual({ rateA: 1, rateB: 1.05 });
  });
});

describe('sourceOffsetSeconds', () => {
  it('gives the B source offset at and after the window start', () => {
    const bStart = 1.5;
    const rateB = 1.1;
    expect(sourceOffsetSeconds(2, 2, bStart * rateB, rateB)).toBeCloseTo(1.65, 10);
    expect(sourceOffsetSeconds(3, 2, bStart * rateB, rateB)).toBeCloseTo(1.65 + 1.1, 10);
  });

  it('advances A at its rate from output time 0', () => {
    expect(sourceOffsetSeconds(3, 0, 0, 0.9)).toBeCloseTo(2.7, 10);
  });
});

describe('gainCurve', () => {
  it('samples the full window from 1 to 0 for A and 0 to 1 for B', () => {
    const a = gainCurve('A', 0, 5);
    const b = gainCurve('B', 0, 5);
    expect(a.length).toBe(5);
    expect(a[0]).toBeCloseTo(1, 6);
    expect(a[4]).toBeCloseTo(0, 6);
    expect(b[0]).toBeCloseTo(0, 6);
    expect(b[4]).toBeCloseTo(1, 6);
    expect(a[2]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(b[2]).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('starts mid-window at the law value and ends at the endpoint', () => {
    const a = gainCurve('A', 0.5, 9);
    expect(a[0]).toBeCloseTo(Math.cos(Math.PI / 4), 6);
    expect(a[8]).toBeCloseTo(0, 6);
  });

  it('uses 128 points by default and at least 2', () => {
    expect(gainCurve('A', 0).length).toBe(128);
    expect(gainCurve('B', 0, 1).length).toBe(2);
  });
});

// ---- fake audio context -------------------------------------------------------------------

interface ParamCall {
  fn: 'setValueAtTime' | 'setValueCurveAtTime' | 'cancelScheduledValues';
  args: unknown[];
}

class FakeParam {
  value = 1;
  calls: ParamCall[] = [];
  setValueAtTime(v: number, t: number): void {
    this.calls.push({ fn: 'setValueAtTime', args: [v, t] });
  }
  setValueCurveAtTime(curve: Float32Array, t: number, d: number): void {
    this.calls.push({ fn: 'setValueCurveAtTime', args: [curve, t, d] });
  }
  cancelScheduledValues(t: number): void {
    this.calls.push({ fn: 'cancelScheduledValues', args: [t] });
  }
}

class FakeSource {
  buffer: unknown = null;
  playbackRate = { value: 1 };
  onended: unknown = null;
  startArgs: number[] | null = null;
  stopArgs: number[][] = [];
  connect(): void {}
  disconnect(): void {}
  start(...a: number[]): void {
    this.startArgs = a;
  }
  stop(...a: number[]): void {
    this.stopArgs.push(a);
  }
}

class FakeGain {
  gain = new FakeParam();
  connect(): void {}
}

class FakeContext {
  currentTime = 10;
  destination = {};
  gains: FakeGain[] = [];
  sources: FakeSource[] = [];
  createGain(): FakeGain {
    const g = new FakeGain();
    this.gains.push(g);
    return g;
  }
  createBufferSource(): FakeSource {
    const s = new FakeSource();
    this.sources.push(s);
    return s;
  }
}

function makePlayer(ctx: FakeContext, rateA = 0.9, rateB = 1.1, durA = 30, durB = 30) {
  return createCrossfadePlayer(ctx as unknown as AudioContext, {
    bufferA: { duration: durA } as AudioBuffer,
    bufferB: { duration: durB } as AudioBuffer,
    window: WINDOW,
    bStartSeconds: 1.5,
    rateA,
    rateB,
  });
}

function curves(g: FakeGain) {
  return g.gain.calls.filter((c) => c.fn === 'setValueCurveAtTime');
}

describe('createCrossfadePlayer', () => {
  it('starts A at 0 with rateA and B at the window start with offset bStartSeconds * rateB', () => {
    const ctx = new FakeContext();
    const player = makePlayer(ctx);
    player.start(0);
    expect(ctx.sources.length).toBe(2);
    const [a, b] = ctx.sources;
    expect(a.playbackRate.value).toBe(0.9);
    expect(a.startArgs).toEqual([10, 0]);
    expect(a.stopArgs.at(-1)?.[0]).toBeCloseTo(10 + WINDOW.endSeconds, 10);
    expect(b.playbackRate.value).toBe(1.1);
    expect(b.startArgs?.[0]).toBeCloseTo(10 + WINDOW.startSeconds, 10);
    expect(b.startArgs?.[1]).toBeCloseTo(1.5 * 1.1, 10);
    expect(player.isPlaying()).toBe(true);
  });

  it('schedules both gain curves on the audio clock across the window', () => {
    const ctx = new FakeContext();
    makePlayer(ctx).start(0);
    const [gA, gB] = ctx.gains;
    const [cA] = curves(gA);
    const [cB] = curves(gB);
    expect(curves(gA).length).toBe(1);
    expect(curves(gB).length).toBe(1);
    expect(cA.args[1]).toBeCloseTo(12, 10);
    expect(cA.args[2]).toBeCloseTo(2, 10);
    expect(cB.args[1]).toBeCloseTo(12, 10);
    expect(cB.args[2]).toBeCloseTo(2, 10);
    const ca = cA.args[0] as Float32Array;
    const cb = cB.args[0] as Float32Array;
    expect(ca[0]).toBeCloseTo(1, 6);
    expect(ca[ca.length - 1]).toBeCloseTo(0, 6);
    expect(cb[0]).toBeCloseTo(0, 6);
    expect(cb[cb.length - 1]).toBeCloseTo(1, 6);
  });

  it('starting mid-window plays both tracks now and schedules the rest of the curves', () => {
    const ctx = new FakeContext();
    makePlayer(ctx).start(3);
    const [a, b] = ctx.sources;
    expect(a.startArgs?.[0]).toBe(10);
    expect(a.startArgs?.[1]).toBeCloseTo(3 * 0.9, 10);
    expect(a.stopArgs.at(-1)?.[0]).toBeCloseTo(11, 10);
    expect(b.startArgs?.[0]).toBe(10);
    expect(b.startArgs?.[1]).toBeCloseTo(1.5 * 1.1 + 1 * 1.1, 10);
    const [gA, gB] = ctx.gains;
    const cA = curves(gA)[0];
    const cB = curves(gB)[0];
    expect(cA.args[1]).toBeCloseTo(10, 10);
    expect(cA.args[2]).toBeCloseTo(1, 10);
    expect((cA.args[0] as Float32Array)[0]).toBeCloseTo(Math.cos(Math.PI / 4), 5);
    expect((cB.args[0] as Float32Array)[0]).toBeCloseTo(Math.sin(Math.PI / 4), 5);
    const setA = gA.gain.calls.filter((c) => c.fn === 'setValueAtTime').at(-1);
    expect(setA?.args[0]).toBeCloseTo(Math.cos(Math.PI / 4), 5);
  });

  it('starting after the window plays B alone with no curves and A at 0', () => {
    const ctx = new FakeContext();
    makePlayer(ctx).start(6);
    expect(ctx.sources.length).toBe(1);
    expect(ctx.sources[0].playbackRate.value).toBe(1.1);
    expect(ctx.sources[0].startArgs?.[1]).toBeCloseTo(1.5 * 1.1 + 4 * 1.1, 10);
    const [gA, gB] = ctx.gains;
    expect(curves(gA).length).toBe(0);
    expect(curves(gB).length).toBe(0);
    const lastA = gA.gain.calls.filter((c) => c.fn === 'setValueAtTime').at(-1);
    const lastB = gB.gain.calls.filter((c) => c.fn === 'setValueAtTime').at(-1);
    expect(lastA?.args[0]).toBe(0);
    expect(lastB?.args[0]).toBe(1);
  });

  it('tracks the audio clock for position, and stop silences and halts', () => {
    const ctx = new FakeContext();
    const player = makePlayer(ctx);
    player.start(1);
    ctx.currentTime += 0.5;
    expect(player.positionSeconds()).toBeCloseTo(1.5, 10);
    player.stop();
    expect(player.isPlaying()).toBe(false);
    expect(player.positionSeconds()).toBeCloseTo(1.5, 10);
    expect(ctx.sources.every((s) => s.stopArgs.length > 0)).toBe(true);
  });

  it('seekTo restarts the sources at the new position', () => {
    const ctx = new FakeContext();
    const player = makePlayer(ctx);
    player.start(0);
    player.seekTo(1);
    expect(ctx.sources.length).toBe(4);
    expect(ctx.sources[2].startArgs?.[1]).toBeCloseTo(0.9, 10);
  });
});
