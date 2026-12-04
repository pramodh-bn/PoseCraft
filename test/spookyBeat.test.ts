// Task 9.2: tests for the Spooky voice helpers that need no Web Audio (Requirements 44.11, 44.13, 44.16).
// The voices, reverb and limiter are rendered in test/generatedBeatTiming.test.ts (headless browser).
import { describe, expect, it } from 'vitest';
import {
  COMPRESSOR_LATENCY_SECONDS,
  REVERB_SECONDS,
  SPOOKY_PEAK_CEILING,
  createLimiterCurve,
  mulberry32,
} from '../src/audio/spookyVoices';
import voicesSource from '../src/audio/spookyVoices.ts?raw';
import scheduleSource from '../src/audio/spookySchedule.ts?raw';
import randomSource from '../src/audio/seededRandom.ts?raw';

describe('mulberry32', () => {
  it('gives the same sequence for the same seed and stays in [0, 1)', () => {
    const a = mulberry32(0x5eed00ff);
    const b = mulberry32(0x5eed00ff);
    for (let i = 0; i < 1000; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('gives different sequences for the reverb seeds', () => {
    const l = mulberry32(0x5eed0001);
    const r = mulberry32(0x5eed0002);
    expect(l()).not.toBe(r());
  });
});

describe('limiter curve', () => {
  const curve = createLimiterCurve();

  it('maps 0 to exactly 0 and stays under the peak ceiling', () => {
    expect(curve[(curve.length - 1) / 2]).toBe(0);
    for (const v of curve) expect(Math.abs(v)).toBeLessThanOrEqual(SPOOKY_PEAK_CEILING);
    expect(SPOOKY_PEAK_CEILING).toBeLessThanOrEqual(Math.pow(10, -1 / 20)); // -1 dBFS
  });

  it('is odd-symmetric and increasing', () => {
    for (let i = 0; i < curve.length; i++) expect(curve[i]).toBeCloseTo(-curve[curve.length - 1 - i], 6);
    for (let i = 1; i < curve.length; i++) expect(curve[i]).toBeGreaterThanOrEqual(curve[i - 1]);
  });
});

describe('Spooky sources', () => {
  it('has the 1.5 s reverb tail and the 6 ms compressor look-ahead', () => {
    expect(REVERB_SECONDS).toBe(1.5);
    expect(COMPRESSOR_LATENCY_SECONDS).toBeCloseTo(0.006, 6);
  });

  it('uses no Math.random, no network and no audio file', () => {
    for (const src of [voicesSource, scheduleSource, randomSource]) {
      const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
      expect(code).not.toMatch(/Math\.random/);
      expect(code).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|decodeAudioData|new\s+Audio\s*\(/);
      expect(code).not.toMatch(/\.(mp3|wav|ogg|m4a|flac|aac|webm|mp4)\b/i);
    }
  });
});
