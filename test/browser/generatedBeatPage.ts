// Test-only page script (see generatedBeatPage.html). Renders a BeatEvent[] with the real
// renderBeatSchedule into an OfflineAudioContext, one drum kind per render, and returns the
// onset times found in the rendered samples. Counts any fetch, XMLHttpRequest, decodeAudioData
// or Audio element use during the render.
import { renderBeatSchedule } from '../../src/audio/generatedBeat';
import type { BeatEvent } from '../../src/audio/beatSchedule';

const SAMPLE_RATE = 44100;
/** An onset is the first sample above this share of the buffer peak. */
const ONSET_LEVEL = 0.05;
/** Quiet time after an onset before the next one counts. Under the shortest event gap (167 ms at 180 BPM). */
const REFRACTORY_SECONDS = 0.12;

export interface RenderResult {
  onsets: Record<string, number[]>;
  peaks: Record<string, number>;
  /** Calls seen while rendering. All must be 0. */
  forbiddenCalls: string[];
}

export function detectOnsets(data: Float32Array, sampleRate: number): { onsets: number[]; peak: number } {
  let peak = 0;
  for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  const onsets: number[] = [];
  if (peak === 0) return { onsets, peak };
  const level = peak * ONSET_LEVEL;
  const gap = Math.round(REFRACTORY_SECONDS * sampleRate);
  let last = -Infinity;
  for (let i = 0; i < data.length; i++) {
    if (Math.abs(data[i]) > level && i - last >= gap) {
      onsets.push(i / sampleRate);
      last = i;
    }
  }
  return { onsets, peak };
}

async function render(schedule: BeatEvent[], lengthSeconds: number): Promise<RenderResult> {
  const forbiddenCalls: string[] = [];
  const realFetch = window.fetch;
  const realXhrOpen = XMLHttpRequest.prototype.open;
  const realDecode = BaseAudioContext.prototype.decodeAudioData;
  const RealAudio = window.Audio;
  window.fetch = ((...args: Parameters<typeof fetch>) => {
    forbiddenCalls.push(`fetch ${String(args[0])}`);
    return realFetch.apply(window, args);
  }) as typeof fetch;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
    forbiddenCalls.push(`XMLHttpRequest ${String(args[1])}`);
    return (realXhrOpen as (...a: unknown[]) => void).apply(this, args);
  } as typeof XMLHttpRequest.prototype.open;
  BaseAudioContext.prototype.decodeAudioData = function (this: BaseAudioContext, ...args: unknown[]) {
    forbiddenCalls.push('decodeAudioData');
    return (realDecode as (...a: unknown[]) => Promise<AudioBuffer>).apply(this, args);
  } as typeof BaseAudioContext.prototype.decodeAudioData;
  window.Audio = function () {
    forbiddenCalls.push('new Audio');
    return new RealAudio();
  } as unknown as typeof Audio;

  const onsets: Record<string, number[]> = {};
  const peaks: Record<string, number> = {};
  try {
    for (const kind of ['kick', 'clap', 'hihat'] as const) {
      const ctx = new OfflineAudioContext(1, Math.ceil(lengthSeconds * SAMPLE_RATE), SAMPLE_RATE);
      renderBeatSchedule(ctx, schedule.filter((e) => e.kind === kind));
      const buffer = await ctx.startRendering();
      const found = detectOnsets(buffer.getChannelData(0), SAMPLE_RATE);
      onsets[kind] = found.onsets;
      peaks[kind] = found.peak;
    }
  } finally {
    window.fetch = realFetch;
    XMLHttpRequest.prototype.open = realXhrOpen;
    BaseAudioContext.prototype.decodeAudioData = realDecode;
    window.Audio = RealAudio;
  }
  return { onsets, peaks, forbiddenCalls };
}

(window as unknown as { __beatPage: { render: typeof render; sampleRate: number } }).__beatPage = {
  render,
  sampleRate: SAMPLE_RATE,
};
