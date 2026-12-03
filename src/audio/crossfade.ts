// Clip audio and uploaded-track crossfade (Requirement 30, Cut-4).
// The pure parts (gain law, rates, window position, source offsets) use no DOM and no audio nodes,
// so Node tests can import this file. The Web Audio player at the bottom only touches the
// AudioContext it is given. Audio stays local: buffers come from files the user chose, decoded
// in memory. Nothing here makes a network request.
import { SPEED_SCALE_MAX, SPEED_SCALE_MIN } from '../tempo/tempoTypes';
import type { WorkingTempo } from '../tempo/tempoTypes';

/** Transition_Window on the Output_Timeline, in seconds. */
export interface CrossfadeWindow {
  startSeconds: number;
  endSeconds: number;
}

/**
 * Equal-power crossfade law (Requirement 30.4). `t` is the position inside the Transition_Window,
 * clamped to [0, 1]. gainA is 1 and gainB is 0 at t = 0, the reverse at t = 1, and
 * gainA² + gainB² = 1 everywhere.
 */
export function crossfadeGains(tNormalized: number): { gainA: number; gainB: number } {
  const t = Number.isFinite(tNormalized) ? Math.min(1, Math.max(0, tNormalized)) : 0;
  const gainA = t === 1 ? 0 : Math.cos((t * Math.PI) / 2);
  const gainB = t === 0 ? 0 : Math.sin((t * Math.PI) / 2);
  return { gainA, gainB };
}

/** Normalised position of an output time in the window: 0 before it, 1 after it. */
export function crossfadePosition(outputSeconds: number, window: CrossfadeWindow): number {
  const len = window.endSeconds - window.startSeconds;
  if (!(len > 0)) return outputSeconds < window.startSeconds ? 0 : 1;
  return Math.min(1, Math.max(0, (outputSeconds - window.startSeconds) / len));
}

/** Gains at an output time (30.1): A alone before the window, B alone after it. */
export function crossfadeGainsAt(
  outputSeconds: number,
  window: CrossfadeWindow,
): { gainA: number; gainB: number } {
  return crossfadeGains(crossfadePosition(outputSeconds, window));
}

function inRange(s: number): boolean {
  return Number.isFinite(s) && s >= SPEED_SCALE_MIN && s <= SPEED_SCALE_MAX;
}

/**
 * playbackRate for the two audio tracks (30.3, 30.5). They equal Speed_Scale_A and Speed_Scale_B
 * from the WorkingTempo. Both are 1 under the out-of-range warning, and any single scale outside
 * the Speed_Scale_Range (or not finite) also falls back to 1.
 */
export function crossfadeRates(
  tempo: Pick<WorkingTempo, 'scaleA' | 'scaleB' | 'warning'>,
): { rateA: number; rateB: number } {
  if (tempo.warning === 'out-of-range') return { rateA: 1, rateB: 1 };
  return {
    rateA: inRange(tempo.scaleA) ? tempo.scaleA : 1,
    rateB: inRange(tempo.scaleB) ? tempo.scaleB : 1,
  };
}

/**
 * Position in the source buffer (seconds) for an output time. `outputStartOfTrack` is the output
 * time at which the track is at `sourceStartSeconds`. The track advances `rate` source seconds per
 * output second.
 */
export function sourceOffsetSeconds(
  outputSeconds: number,
  outputStartOfTrack: number,
  sourceStartSeconds: number,
  rate: number,
): number {
  return sourceStartSeconds + (outputSeconds - outputStartOfTrack) * rate;
}

const CURVE_POINTS = 128;

/** Samples of one gain over the normalised range [t0, 1] for `setValueCurveAtTime`. */
export function gainCurve(which: 'A' | 'B', t0: number, points: number = CURVE_POINTS): Float32Array {
  const n = Math.max(2, Math.floor(points));
  const out = new Float32Array(n);
  const from = Math.min(1, Math.max(0, t0));
  for (let k = 0; k < n; k++) {
    const g = crossfadeGains(from + ((1 - from) * k) / (n - 1));
    out[k] = which === 'A' ? g.gainA : g.gainB;
  }
  return out;
}

export interface CrossfadePlayerOptions {
  /** Decoded audio of Clip A (clip audio, or the uploaded file for A). */
  bufferA: AudioBuffer;
  /** Decoded audio of Clip B. */
  bufferB: AudioBuffer;
  /** Transition_Window on the Output_Timeline, in seconds (same timeline as the video). */
  window: CrossfadeWindow;
  /** B_Start in seconds of Clip B on its scaled timeline (bStart frames / 30). */
  bStartSeconds: number;
  /** From `crossfadeRates`. */
  rateA: number;
  rateB: number;
  /** Optional output node; defaults to ctx.destination. */
  destination?: AudioNode;
}

export interface CrossfadePlayer {
  /** Starts (or restarts) playback at an output time. */
  start(outputSeconds: number): void;
  /** Same as start(); used by pause/resume and the source switch (27.5). */
  seekTo(outputSeconds: number): void;
  /** Stops both tracks and silences them. */
  stop(): void;
  /** Current output time, tracking the AudioContext clock while playing. */
  positionSeconds(): number;
  isPlaying(): boolean;
}

/**
 * Plays Clip A's audio, crossfades to Clip B across the Transition_Window and plays Clip B, on the
 * Output_Timeline. The gains follow `crossfadeGains` through sampled curves on the audio clock.
 */
export function createCrossfadePlayer(ctx: AudioContext, opts: CrossfadePlayerOptions): CrossfadePlayer {
  const { bufferA, bufferB, window, bStartSeconds, rateA, rateB } = opts;
  const dest = opts.destination ?? ctx.destination;
  const gainNodeA = ctx.createGain();
  const gainNodeB = ctx.createGain();
  gainNodeA.connect(dest);
  gainNodeB.connect(dest);
  gainNodeA.gain.value = 0;
  gainNodeB.gain.value = 0;

  let sources: AudioBufferSourceNode[] = [];
  let playing = false;
  let anchorCtx = 0;
  let anchorOut = 0;

  function clearSources(): void {
    for (const s of sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        // already stopped or never started
      }
      s.disconnect();
    }
    sources = [];
    const now = ctx.currentTime;
    for (const g of [gainNodeA.gain, gainNodeB.gain]) {
      g.cancelScheduledValues(now);
      g.setValueAtTime(0, now);
    }
  }

  function addSource(
    buffer: AudioBuffer,
    node: GainNode,
    rate: number,
    ctxWhen: number,
    offset: number,
    ctxStop: number | null,
  ): void {
    if (!(offset < buffer.duration)) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    src.connect(node);
    src.start(ctxWhen, Math.max(0, offset));
    if (ctxStop !== null) src.stop(Math.max(ctxStop, ctxWhen));
    sources.push(src);
  }

  function start(outputSeconds: number): void {
    clearSources();
    const now = ctx.currentTime;
    const out = Math.max(0, outputSeconds);
    anchorCtx = now;
    anchorOut = out;
    playing = true;
    const toCtx = (o: number): number => now + (o - out);
    const { startSeconds, endSeconds } = window;

    // Clip A: output time 0 is source time 0. Plays until the window ends.
    if (out < endSeconds) {
      addSource(bufferA, gainNodeA, rateA, now, sourceOffsetSeconds(out, 0, 0, rateA), toCtx(endSeconds));
    }
    // Clip B: at the window start it is at B_Start, and it plays on to the end of its buffer.
    const bFrom = Math.max(out, startSeconds);
    addSource(
      bufferB,
      gainNodeB,
      rateB,
      toCtx(bFrom),
      sourceOffsetSeconds(bFrom, startSeconds, bStartSeconds * rateB, rateB),
      null,
    );

    // Gains: A is 1 and B is 0 before the window, then the cos/sin curves, then A is 0 and B is 1.
    const len = endSeconds - startSeconds;
    const t0 = crossfadePosition(out, window);
    const g0 = crossfadeGains(t0);
    gainNodeA.gain.setValueAtTime(g0.gainA, now);
    gainNodeB.gain.setValueAtTime(g0.gainB, now);
    const curveStart = toCtx(Math.max(out, startSeconds));
    const curveDur = toCtx(endSeconds) - curveStart;
    if (len > 0 && curveDur > 0) {
      // The curves end at A = 0 and B = 1 and hold those values afterwards.
      gainNodeA.gain.setValueCurveAtTime(gainCurve('A', t0), curveStart, curveDur);
      gainNodeB.gain.setValueCurveAtTime(gainCurve('B', t0), curveStart, curveDur);
    } else if (out >= endSeconds || !(len > 0)) {
      const after = toCtx(Math.max(endSeconds, out));
      gainNodeA.gain.setValueAtTime(0, after);
      gainNodeB.gain.setValueAtTime(1, after);
    }
  }

  function positionSeconds(): number {
    return playing ? anchorOut + (ctx.currentTime - anchorCtx) : anchorOut;
  }

  return {
    start,
    seekTo: start,
    stop(): void {
      anchorOut = positionSeconds();
      playing = false;
      clearSources();
    },
    positionSeconds,
    isPlaying(): boolean {
      return playing;
    },
  };
}

/**
 * Decodes a local audio file (a clip file or an uploaded track) in memory. Reads the Blob with
 * `arrayBuffer()` and decodes it. Resolves to null when the file has no decodable audio.
 */
export async function decodeLocalAudio(ctx: BaseAudioContext, file: Blob): Promise<AudioBuffer | null> {
  try {
    return await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    return null;
  }
}
