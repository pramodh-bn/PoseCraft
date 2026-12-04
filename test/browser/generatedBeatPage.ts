// Test-only page script (see generatedBeatPage.html). Renders a BeatEvent[] with the real
// renderBeatSchedule into an OfflineAudioContext, one drum kind per render, and returns the
// onset times found in the rendered samples. Counts any fetch, XMLHttpRequest, decodeAudioData
// or Audio element use during the render.
import { renderBeatSchedule, startGeneratedBeat } from '../../src/audio/generatedBeat';
import type { BeatEvent } from '../../src/audio/beatSchedule';
import type { BeatStyle, LayerEvent } from '../../src/audio/spookySchedule';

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

/**
 * Onset near each scheduled time. The long Spooky reverb leaves a tail of the earlier hits under every
 * attack, so the threshold is the larger of 5 percent of the local peak and 1.5 times the quiet level
 * just before the attack (the highest sample from 20 ms to 3 ms before the scheduled time). The first
 * sample above it, from 3 ms before to 80 ms after the scheduled time, is the onset. NaN when the
 * window is silent.
 */
export function detectOnsetsAt(data: Float32Array, sampleRate: number, times: number[]): number[] {
  return times.map((s) => {
    const quietFrom = Math.max(0, Math.floor((s - 0.02) * sampleRate));
    const from = Math.max(0, Math.floor((s - 0.003) * sampleRate));
    const to = Math.min(data.length, Math.ceil((s + 0.08) * sampleRate));
    let quiet = 0;
    for (let i = quietFrom; i < from; i++) quiet = Math.max(quiet, Math.abs(data[i]));
    let peak = 0;
    for (let i = from; i < to; i++) peak = Math.max(peak, Math.abs(data[i]));
    if (peak === 0) return NaN;
    const level = Math.max(peak * ONSET_LEVEL, quiet * 1.5);
    for (let i = from; i < to; i++) if (Math.abs(data[i]) > level) return i / sampleRate;
    return NaN;
  });
}
export interface FullRender {
  /** Peak of |sample| over both channels, from the float data. */
  peak: number;
  /** Largest |sample| at or after `silentFrom` (0 when not asked). */
  tailPeak: number;
  /** Interleaved 16-bit PCM as base64, only when asked for. */
  pcmBase64?: string;
  channels: number;
  sampleRate: number;
}

/**
 * Renders a whole beat in stereo, the way the page plays it (all voices, style layer, limiter).
 * `stopAt` makes the beat stop (10 ms fade) at that time. Returns peak data and optionally the audio.
 */
async function renderFull(
  schedule: BeatEvent[],
  lengthSeconds: number,
  style: BeatStyle,
  workingBpm: number | undefined,
  options: { stopAt?: number; silentFrom?: number; wantPcm?: boolean } = {},
): Promise<FullRender> {
  const ctx = new OfflineAudioContext(2, Math.ceil(lengthSeconds * SAMPLE_RATE), SAMPLE_RATE);
  const beat = renderBeatSchedule(ctx, schedule, 0, ctx.destination, style, workingBpm);
  if (options.stopAt !== undefined) beat.silenceAt(options.stopAt);
  const buffer = await ctx.startRendering();
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  let peak = 0;
  let tailPeak = 0;
  const tailFrom = options.silentFrom === undefined ? Infinity : Math.floor(options.silentFrom * SAMPLE_RATE);
  for (let i = 0; i < left.length; i++) {
    const a = Math.max(Math.abs(left[i]), Math.abs(right[i]));
    if (a > peak) peak = a;
    if (i >= tailFrom && a > tailPeak) tailPeak = a;
  }
  const result: FullRender = { peak, tailPeak, channels: 2, sampleRate: SAMPLE_RATE };
  if (options.wantPcm) {
    const bytes = new Uint8Array(left.length * 4);
    const view = new DataView(bytes.buffer);
    for (let i = 0; i < left.length; i++) {
      view.setInt16(i * 4, Math.round(Math.max(-1, Math.min(1, left[i])) * 32767), true);
      view.setInt16(i * 4 + 2, Math.round(Math.max(-1, Math.min(1, right[i])) * 32767), true);
    }
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    result.pcmBase64 = btoa(bin);
  }
  return result;
}

async function render(
  schedule: BeatEvent[],
  lengthSeconds: number,
  style: BeatStyle = 'classic',
  workingBpm?: number,
): Promise<RenderResult> {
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
      const events = schedule.filter((e) => e.kind === kind);
      if (style === 'spooky') {
        // One drum voice alone, so the drone and bell do not hide its attack. The clap keeps its repeat and reverb.
        renderBeatSchedule(ctx, events, 0, ctx.destination, 'spooky', workingBpm, []);
        const buffer = await ctx.startRendering();
        const data = buffer.getChannelData(0);
        onsets[kind] = detectOnsetsAt(data, SAMPLE_RATE, events.map((e) => e.timeSeconds));
        peaks[kind] = detectOnsets(data, SAMPLE_RATE).peak;
        continue;
      }
      renderBeatSchedule(ctx, events);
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


/**
 * Renders each given Spooky layer event alone (moved to 0.3 s) through the real Spooky
 * voices and returns the onset error in seconds (found minus scheduled), NaN when silent. Alone,
 * so that the ring of the previous note and the reverb tail cannot hide the attack.
 */
async function probeLayerOnsets(events: LayerEvent[], workingBpm: number): Promise<{ errors: number[]; peaks: number[] }> {
  const errors: number[] = [];
  const peaks: number[] = [];
  for (const e of events) {
    const ctx = new OfflineAudioContext(1, Math.ceil(1.5 * SAMPLE_RATE), SAMPLE_RATE);
    renderBeatSchedule(ctx, [], 0, ctx.destination, 'spooky', workingBpm, [{ ...e, timeSeconds: 0.3 }]);
    const data = (await ctx.startRendering()).getChannelData(0);
    errors.push(detectOnsetsAt(data, SAMPLE_RATE, [0.3])[0] - 0.3);
    peaks.push(detectOnsets(data, SAMPLE_RATE).peak);
  }
  return { errors, peaks };
}
/** Fixed events for the Classic fingerprint (test input only, not a tempo). */
const FINGERPRINT_EVENTS: BeatEvent[] = [
  { timeSeconds: 0.1, kind: 'kick' },
  { timeSeconds: 0.5, kind: 'clap' },
  { timeSeconds: 0.8, kind: 'hihat' },
  { timeSeconds: 1.1, kind: 'accent-kick' },
];

/**
 * Renders the Classic voices with a fixed Math.random sequence and returns peak, RMS and ten
 * window RMS values rounded to 4 decimals. Used to show the Classic sound did not change.
 */
async function classicFingerprint(): Promise<number[]> {
  const realRandom = Math.random;
  let s = 12345;
  Math.random = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  try {
    const ctx = new OfflineAudioContext(1, 2 * SAMPLE_RATE, SAMPLE_RATE);
    renderBeatSchedule(ctx, FINGERPRINT_EVENTS);
    const data = (await ctx.startRendering()).getChannelData(0);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < data.length; i++) {
      peak = Math.max(peak, Math.abs(data[i]));
      sum += data[i] * data[i];
    }
    const out = [peak, Math.sqrt(sum / data.length)];
    const win = Math.floor(data.length / 10);
    for (let w = 0; w < 10; w++) {
      let ws = 0;
      for (let i = w * win; i < (w + 1) * win; i++) ws += data[i] * data[i];
      out.push(Math.sqrt(ws / win));
    }
    return out.map((v) => Math.round(v * 10000) / 10000);
  } finally {
    Math.random = realRandom;
  }
}

export interface PlayerCheck {
  state: string;
  errors: string[];
  /** RMS of the output 0.6 s after starting in the middle of a chord. */
  rmsAfterStart: number;
  /** RMS 0.6 s after a seekTo into the middle of another chord. */
  rmsAfterSeek: number;
  /** Largest |sample| in a 46 ms window that begins 150 ms after stop(). */
  peakAfterStop: number;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs the real-time Spooky player on a real AudioContext into an AnalyserNode. The grid has only a
 * kick at 0 and one 200 s later, so the sound in between is the drone alone. Starting mid-chord and
 * seeking mid-chord must not be silent, and stop() must silence the drone and reverb within 100 ms.
 */
async function playerCheck(workingBpm: number): Promise<PlayerCheck> {
  const ctx = new AudioContext();
  const errors: string[] = [];
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  const mute = ctx.createGain();
  mute.gain.value = 0;
  analyser.connect(mute).connect(ctx.destination); // keeps the analyser in the pulled graph
  const grid: BeatEvent[] = [
    { timeSeconds: 0, kind: 'kick' },
    { timeSeconds: 200, kind: 'kick' },
  ];
  const rms = () => {
    const d = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(d);
    let s = 0;
    for (let i = 0; i < d.length; i++) s += d[i] * d[i];
    return Math.sqrt(s / d.length);
  };
  try {
    await ctx.resume();
    const bar = 240 / workingBpm;
    const handle = startGeneratedBeat(ctx, grid, 0.5 * bar, {
      style: 'spooky',
      workingBpm,
      destination: analyser,
      onError: (m) => errors.push(m),
    });
    await wait(600);
    const rmsAfterStart = rms();
    handle.seekTo(2.5 * bar);
    await wait(600);
    const rmsAfterSeek = rms();
    handle.stop();
    await wait(150);
    const d = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(d);
    let peakAfterStop = 0;
    for (let i = 0; i < d.length; i++) peakAfterStop = Math.max(peakAfterStop, Math.abs(d[i]));
    return { state: ctx.state, errors, rmsAfterStart, rmsAfterSeek, peakAfterStop };
  } finally {
    await ctx.close();
  }
}

(window as unknown as { __beatPage: { render: typeof render; renderFull: typeof renderFull; playerCheck: typeof playerCheck; probeLayerOnsets: typeof probeLayerOnsets; sampleRate: number; classicFingerprint: typeof classicFingerprint } }).__beatPage = {
  render,
  renderFull,
  playerCheck,
  probeLayerOnsets,
  sampleRate: SAMPLE_RATE,
  classicFingerprint,
};
