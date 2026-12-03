// Generated drum loop: synth and lookahead player (stage M3, Requirements 28.1, 28.2, 28.6, 28.8, 31.4).
// A basic drum loop built only from oscillators and one noise buffer that is filled in memory
// at run time. No audio file, no sample, no recording, no vocals, no network.
// The synth takes any BaseAudioContext, so an OfflineAudioContext can render it (task 4.8).
// The tempo is in the schedule (BeatEvent[]). This module holds no BPM.
import type { BeatEvent } from './beatSchedule';

type Kind = BeatEvent['kind'];

const NOISE_SECONDS = 0.5;
const MASTER_LEVEL = 0.6; // headroom: kick, clap and hi-hat can sound together
const MIN_GAIN = 0.001; // exponential ramps cannot reach 0

/** Lookahead scheduler timing (design: tick every 25 ms, schedule the next 100 ms). */
export const SCHEDULER_TICK_MS = 25;
export const SCHEDULE_AHEAD_SECONDS = 0.1;
/** Events that are already later than this when the scheduler reaches them are dropped. */
const MAX_LATE_SECONDS = 0.05;
/** Short fade on stop, seek and replace, so cutting the old voices does not click. */
const FADE_OUT_SECONDS = 0.01;

/** One burst of white noise from Math.random(), built in memory. Not read from any file. */
export function createNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function kick(ctx: BaseAudioContext, when: number, out: AudioNode, accent: boolean): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  const f0 = accent ? 190 : 150;
  const f1 = accent ? 45 : 50;
  const peak = accent ? 1 : 0.85;
  osc.frequency.setValueAtTime(f0, when);
  osc.frequency.exponentialRampToValueAtTime(f1, when + 0.08);
  gain.gain.setValueAtTime(peak, when);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, when + 0.15);
  osc.connect(gain).connect(out);
  osc.start(when);
  osc.stop(when + 0.18);
}

function clap(ctx: BaseAudioContext, when: number, out: AudioNode, noise: AudioBuffer): void {
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  src.buffer = noise;
  filter.type = 'bandpass';
  filter.frequency.value = 1200;
  filter.Q.value = 1;
  // Three quick decaying repeats 10 ms apart, then a short tail.
  const levels = [0.9, 0.7, 0.5];
  gain.gain.setValueAtTime(MIN_GAIN, when);
  levels.forEach((level, i) => {
    const t = when + i * 0.01;
    gain.gain.setValueAtTime(level, t);
    gain.gain.exponentialRampToValueAtTime(0.05, t + 0.008);
  });
  const tail = when + levels.length * 0.01;
  gain.gain.setValueAtTime(0.5, tail);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, tail + 0.12);
  src.connect(filter).connect(gain).connect(out);
  src.start(when, 0, 0.2);
}

function hihat(ctx: BaseAudioContext, when: number, out: AudioNode, noise: AudioBuffer): void {
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  src.buffer = noise;
  filter.type = 'highpass';
  filter.frequency.value = 7000;
  gain.gain.setValueAtTime(0.35, when);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, when + 0.03);
  src.connect(filter).connect(gain).connect(out);
  src.start(when, 0, 0.05);
}

/**
 * Plays one drum voice starting at `when` (seconds on the context clock) into `destination`.
 * `noise` is the buffer from `createNoiseBuffer`, shared by clap and hi-hat.
 */
export function scheduleDrum(
  ctx: BaseAudioContext,
  kind: Kind,
  when: number,
  destination: AudioNode,
  noise: AudioBuffer,
): void {
  if (kind === 'kick') kick(ctx, when, destination, false);
  else if (kind === 'accent-kick') kick(ctx, when, destination, true);
  else if (kind === 'clap') clap(ctx, when, destination, noise);
  else hihat(ctx, when, destination, noise);
}

/**
 * Schedules a whole schedule at once: an event at output time t sounds at `offsetSeconds + t`
 * on the context clock. For offline rendering. Returns nothing; call `startRendering()` after.
 */
export function renderBeatSchedule(
  ctx: BaseAudioContext,
  schedule: BeatEvent[],
  offsetSeconds: number = 0,
  destination: AudioNode = ctx.destination,
): void {
  const master = ctx.createGain();
  master.gain.value = MASTER_LEVEL;
  master.connect(destination);
  const noise = createNoiseBuffer(ctx);
  for (const e of schedule) scheduleDrum(ctx, e.kind, offsetSeconds + e.timeSeconds, master, noise);
}

export interface GeneratedBeatOptions {
  /** Called with the browser's own message when Web Audio fails to start or run. */
  onError?: (message: string) => void;
  /** Where the beat goes. Default: `ctx.destination`. */
  destination?: AudioNode;
}

export interface GeneratedBeatHandle {
  /** Silences the beat within 100 ms and stops the scheduler. */
  stop(): void;
  /** Moves the transport position (output seconds). Later events play in phase. */
  seekTo(seconds: number): void;
  /**
   * Replaces the schedule (a new Working_BPM). Events already handed to Web Audio, at most
   * 100 ms ahead, still play. The new schedule takes over after the last of them.
   */
  setSchedule(schedule: BeatEvent[]): void;
}

function messageOf(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  const text = String(e);
  return text || 'Web Audio failed.';
}

function inertHandle(): GeneratedBeatHandle {
  return { stop() {}, seekTo() {}, setSchedule() {} };
}

/** First index whose time is after `after`. `schedule` must be sorted by time. */
function firstIndexAfter(schedule: BeatEvent[], after: number): number {
  let lo = 0;
  let hi = schedule.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (schedule[mid].timeSeconds > after) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

/**
 * Plays `schedule` through the page's output timeline. Output time `startAtSeconds` sounds
 * now. A 25 ms timer hands every event inside the next 100 ms to Web Audio with an exact
 * start time, so main-thread jitter does not move the beat.
 *
 * Transport: pause is `stop()`; play after a pause is a new call with the paused position,
 * which keeps the beat in phase because the events come from the schedule. Scrubbing is
 * `seekTo(seconds)`.
 */
export function startGeneratedBeat(
  ctx: AudioContext,
  schedule: BeatEvent[],
  startAtSeconds: number,
  options: GeneratedBeatOptions = {},
): GeneratedBeatHandle {
  const report = (e: unknown) => options.onError?.(messageOf(e));
  const destination = options.destination ?? ctx.destination;

  let events = schedule;
  let noise: AudioBuffer;
  let bus: GainNode;
  let anchorCtxTime = 0; // context time at which output time `anchorOutput` sounds
  let anchorOutput = 0;
  let cursor = 0; // events after this output time are not scheduled yet
  let next = 0;
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | undefined;

  const newBus = () => {
    const g = ctx.createGain();
    g.gain.value = MASTER_LEVEL;
    g.connect(destination);
    return g;
  };

  const dropBus = (old: GainNode) => {
    try {
      const t = ctx.currentTime;
      old.gain.cancelScheduledValues(t);
      old.gain.setValueAtTime(old.gain.value, t);
      old.gain.linearRampToValueAtTime(0, t + FADE_OUT_SECONDS);
      setTimeout(() => {
        try { old.disconnect(); } catch { /* already disconnected */ }
      }, 50);
    } catch {
      try { old.disconnect(); } catch { /* already disconnected */ }
    }
  };

  const place = (outputSeconds: number) => {
    anchorOutput = outputSeconds;
    anchorCtxTime = ctx.currentTime;
    cursor = outputSeconds - 1e-9; // an event exactly at the position still plays
    next = firstIndexAfter(events, cursor);
  };

  const tick = () => {
    if (stopped) return;
    try {
      const now = ctx.currentTime;
      const horizon = now + SCHEDULE_AHEAD_SECONDS;
      while (next < events.length) {
        const e = events[next];
        const when = anchorCtxTime + (e.timeSeconds - anchorOutput);
        if (when >= horizon) break;
        next++;
        cursor = e.timeSeconds;
        if (when < now - MAX_LATE_SECONDS) continue; // too late to be in time
        scheduleDrum(ctx, e.kind, Math.max(when, now), bus, noise);
      }
    } catch (err) {
      report(err);
      handle.stop();
    }
  };

  const handle: GeneratedBeatHandle = {
    stop() {
      if (stopped) return;
      stopped = true;
      if (timer !== undefined) clearInterval(timer);
      dropBus(bus);
    },
    seekTo(seconds) {
      if (stopped || !Number.isFinite(seconds)) return;
      dropBus(bus);
      bus = newBus();
      place(seconds);
      tick();
    },
    setSchedule(newSchedule) {
      if (stopped) return;
      events = newSchedule;
      next = firstIndexAfter(events, cursor);
    },
  };

  try {
    if (!Number.isFinite(startAtSeconds)) throw new Error('The start position is not a number.');
    noise = createNoiseBuffer(ctx);
    bus = newBus();
    place(startAtSeconds);
    if (ctx.state === 'suspended') {
      ctx.resume().catch((err: unknown) => {
        report(err);
        handle.stop();
      });
    }
    timer = setInterval(tick, SCHEDULER_TICK_MS);
    tick();
  } catch (err) {
    stopped = true;
    if (timer !== undefined) clearInterval(timer);
    report(err);
    return inertHandle();
  }
  return handle;
}
