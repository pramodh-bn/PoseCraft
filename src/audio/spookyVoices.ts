// Spooky beat voices, reverb and master limiter (Requirement 44, task 9.2).
// Only oscillators and seeded generated noise. No audio file, no sample, no recording, no vocal,
// no existing melody, no network. All values are the proposals of Open Question 19 and 20.
// Nothing here holds a BPM: the clap repeat takes the beat length from the caller.
import { chordMidi, chordRootMidi, midiToHz, type ChordIndex } from './spookySchedule';

const MIN_GAIN = 0.001;
/** Peak ceiling of the shaper: 10^(-1/20) is 0.8913, so 0.891 stays under -1 dBFS (44.13). */
export const SPOOKY_PEAK_CEILING = 0.891;
export const NOISE_SEED = 0x5eed00ff;
export const REVERB_SEEDS: readonly [number, number] = [0x5eed0001, 0x5eed0002];
export const REVERB_SECONDS = 1.5;
const NOISE_SECONDS = 0.5;
/** The DynamicsCompressorNode delays its output by this much (Chromium look-ahead). Voices start earlier by it. */
export const COMPRESSOR_LATENCY_SECONDS = 0.006;
/** Fade of the final bus gain on stop, seek and style change. Well inside 100 ms (44.14). */
export const SPOOKY_FADE_OUT_SECONDS = 0.01;
const CHORD_GAIN = 0.14;
const CHORD_FADE_SECONDS = 0.25;
const BELL_SECONDS = 3;

/** Seeded generator in [0, 1). The same seed gives the same sequence on every run (44.16). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 0.5 s of seeded white noise for clap and hi-hat. Built in memory, no file. */
export function createSpookyNoise(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const rand = mulberry32(NOISE_SEED);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = rand() * 2 - 1;
  return buffer;
}

/** Stereo reverb impulse: seeded noise with a tail that falls to zero at 1.5 s. */
export function createReverbImpulse(ctx: BaseAudioContext): AudioBuffer {
  const n = Math.max(2, Math.floor(REVERB_SECONDS * ctx.sampleRate));
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const rand = mulberry32(REVERB_SEEDS[ch]);
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < n; i++) data[i] = (rand() * 2 - 1) * Math.pow(1 - i / n, 2.5);
  }
  return buffer;
}

/** Shaper curve `0.891 * tanh(x)` on [-1, 1], odd length so that 0 maps to exactly 0. */
export function createLimiterCurve(): Float32Array<ArrayBuffer> {
  const size = 2049;
  const curve = new Float32Array(size);
  for (let i = 0; i < size; i++) curve[i] = SPOOKY_PEAK_CEILING * Math.tanh((i / (size - 1)) * 2 - 1);
  return curve;
}

export interface SpookyRig {
  /** Dry voices connect here. */
  readonly input: GainNode;
  /** Reverb sends connect here. */
  readonly reverbSend: GainNode;
  /** Final bus gain, after compressor and shaper. Ramping it to 0 silences everything. */
  readonly output: GainNode;
  /** Seeded noise shared by clap and hi-hat. */
  readonly noise: AudioBuffer;
  /** Registers a live source so `dispose` can stop it. */
  track(source: AudioScheduledSourceNode): void;
  /** Ramps the final gain to 0 over 10 ms from `when`. */
  silenceAt(when: number): void;
  /** Stops live oscillators and disconnects the whole rig. */
  dispose(): void;
}

const impulseCache = new WeakMap<BaseAudioContext, AudioBuffer>();
const noiseCache = new WeakMap<BaseAudioContext, AudioBuffer>();

/**
 * Builds: dry input and reverb send (through a ConvolverNode) into a DynamicsCompressorNode
 * (-6 dB, knee 0, ratio 20, attack 3 ms, release 100 ms), then a WaveShaperNode with
 * `0.891 * tanh(x)`, then the bus gain, then `destination`. The shaper keeps the output strictly
 * below 0.891 whatever the voices add up to (44.13).
 */
export function createSpookyRig(ctx: BaseAudioContext, destination: AudioNode, level = 1): SpookyRig {
  let impulse = impulseCache.get(ctx);
  if (!impulse) {
    impulse = createReverbImpulse(ctx);
    impulseCache.set(ctx, impulse);
  }
  let noise = noiseCache.get(ctx);
  if (!noise) {
    noise = createSpookyNoise(ctx);
    noiseCache.set(ctx, noise);
  }
  const input = ctx.createGain();
  const reverbSend = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.normalize = true; // set before the buffer, which is when it is applied
  convolver.buffer = impulse;
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -6;
  compressor.knee.value = 0;
  compressor.ratio.value = 20;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.1;
  const shaper = ctx.createWaveShaper();
  shaper.curve = createLimiterCurve();
  const output = ctx.createGain();
  output.gain.value = level;
  input.connect(compressor);
  reverbSend.connect(convolver);
  convolver.connect(compressor);
  compressor.connect(shaper);
  shaper.connect(output);
  output.connect(destination);

  const live = new Set<AudioScheduledSourceNode>();
  return {
    input,
    reverbSend,
    output,
    noise,
    track(source) {
      live.add(source);
      source.onended = () => live.delete(source);
    },
    silenceAt(when) {
      output.gain.cancelScheduledValues(when);
      output.gain.setValueAtTime(output.gain.value, when);
      output.gain.linearRampToValueAtTime(0, when + SPOOKY_FADE_OUT_SECONDS);
    },
    dispose() {
      for (const s of live) {
        try { s.stop(); } catch { /* already stopped */ }
      }
      live.clear();
      for (const n of [input, reverbSend, convolver, compressor, shaper, output]) {
        try { n.disconnect(); } catch { /* already disconnected */ }
      }
    },
  };
}

/** Start time for a voice: earlier by the compressor look-ahead so the attack lands on the grid. */
export function spookyStart(ctx: BaseAudioContext, when: number): number {
  return Math.max(when - COMPRESSOR_LATENCY_SECONDS, ctx.currentTime);
}

function start(rig: SpookyRig, src: AudioScheduledSourceNode, at: number, stopAt: number): void {
  rig.track(src);
  src.start(at);
  src.stop(stopAt);
}

/** Deep booming kick: sine 120 Hz to 45 Hz in 0.15 s, level 0.95 (1.0 for an accent) down over 0.5 s. */
export function spookyKick(ctx: BaseAudioContext, when: number, rig: SpookyRig, accent = false): void {
  const t = spookyStart(ctx, when);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(120, t);
  osc.frequency.exponentialRampToValueAtTime(45, t + 0.15);
  gain.gain.setValueAtTime(accent ? 1 : 0.95, t);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.5);
  osc.connect(gain).connect(rig.input);
  start(rig, osc, t, t + 0.55);
}

function clapOnce(ctx: BaseAudioContext, t: number, rig: SpookyRig, scale: number): void {
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const env = ctx.createGain();
  const dry = ctx.createGain();
  const send = ctx.createGain();
  src.buffer = rig.noise;
  filter.type = 'bandpass';
  filter.frequency.value = 1500;
  filter.Q.value = 1.2;
  // The Classic clap envelope: three quick repeats 10 ms apart, then a short tail.
  const levels = [0.9, 0.7, 0.5];
  env.gain.setValueAtTime(MIN_GAIN, t);
  levels.forEach((level, i) => {
    const at = t + i * 0.01;
    env.gain.setValueAtTime(level, at);
    env.gain.exponentialRampToValueAtTime(0.05, at + 0.008);
  });
  const tail = t + levels.length * 0.01;
  env.gain.setValueAtTime(0.5, tail);
  env.gain.exponentialRampToValueAtTime(MIN_GAIN, tail + 0.12);
  dry.gain.value = 0.8 * scale;
  send.gain.value = 0.5 * scale;
  src.connect(filter).connect(env);
  env.connect(dry).connect(rig.input);
  env.connect(send).connect(rig.reverbSend);
  rig.track(src);
  src.start(t, 0, 0.2);
}

/**
 * Clap: band-pass noise at 1500 Hz with a reverb send, plus a repeat half a beat later at 40
 * percent of the level. `beatSeconds` is the beat length of the Working_BPM (60 / bpm).
 */
export function spookyClap(ctx: BaseAudioContext, when: number, rig: SpookyRig, beatSeconds: number): void {
  const t = spookyStart(ctx, when);
  clapOnce(ctx, t, rig, 1);
  clapOnce(ctx, t + beatSeconds / 2, rig, 0.4);
}

/** Hi-hat: a 20 ms high-pass noise tick plus a 12 ms band-pass click. Dry only, no repeat. */
export function spookyHihat(ctx: BaseAudioContext, when: number, rig: SpookyRig): void {
  const t = spookyStart(ctx, when);
  const tick = ctx.createBufferSource();
  const hp = ctx.createBiquadFilter();
  const tickGain = ctx.createGain();
  tick.buffer = rig.noise;
  hp.type = 'highpass';
  hp.frequency.value = 8000;
  tickGain.gain.setValueAtTime(0.25, t);
  tickGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.02);
  tick.connect(hp).connect(tickGain).connect(rig.input);
  rig.track(tick);
  tick.start(t, 0, 0.05);

  const click = ctx.createBufferSource();
  const bp = ctx.createBiquadFilter();
  const clickGain = ctx.createGain();
  click.buffer = rig.noise;
  bp.type = 'bandpass';
  bp.frequency.value = 3200;
  bp.Q.value = 10;
  clickGain.gain.setValueAtTime(0.08, t);
  clickGain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.012);
  click.connect(bp).connect(clickGain).connect(rig.input);
  rig.track(click);
  click.start(t, 0, 0.05);
}

/**
 * Drone chord held for `durationSeconds`: two sawtooth oscillators on the root (the second +7
 * cents) through a 400 Hz low-pass whose cutoff drifts slowly, a sine one octave below the root,
 * and sines on the third and fifth at 0.35 of the root level. It fades in over 0.25 s and out
 * over 0.25 s at its end, so the next chord (which fades in at that moment) joins without a gap
 * and nothing retriggers inside the chord.
 */
export function spookyChord(
  ctx: BaseAudioContext,
  when: number,
  rig: SpookyRig,
  chord: ChordIndex,
  durationSeconds: number,
): void {
  if (!(durationSeconds > 0)) return;
  const t = spookyStart(ctx, when);
  const end = t + durationSeconds;
  const stopAt = end + CHORD_FADE_SECONDS + 0.05;
  const [root, third, fifth] = chordMidi(chord).map(midiToHz);
  const out = ctx.createGain();
  const fade = Math.min(CHORD_FADE_SECONDS, durationSeconds / 2);
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(CHORD_GAIN, t + fade);
  out.gain.setValueAtTime(CHORD_GAIN, end);
  out.gain.linearRampToValueAtTime(0, end + fade);
  out.connect(rig.input);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 400;
  lowpass.Q.value = 0.8;
  lowpass.connect(out);
  // Slow cutoff drift (0.1 Hz, plus or minus 120 Hz): the dark tone breathes. No pitch change.
  const drift = ctx.createOscillator();
  const driftDepth = ctx.createGain();
  drift.frequency.value = 0.1;
  driftDepth.gain.value = 120;
  drift.connect(driftDepth).connect(lowpass.frequency);
  start(rig, drift, t, stopAt);

  const saws: [number, number][] = [[root, 0], [root, 7]];
  for (const [hz, cents] of saws) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.value = hz;
    o.detune.value = cents;
    g.gain.value = 0.5;
    o.connect(g).connect(lowpass);
    start(rig, o, t, stopAt);
  }
  const sines: [number, number][] = [[root / 2, 0.8], [third, 0.35], [fifth, 0.35]];
  for (const [hz, level] of sines) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = hz;
    g.gain.value = level;
    o.connect(g).connect(out);
    start(rig, o, t, stopAt);
  }
}

/**
 * Eerie bell: two sines on the chord root two octaves above the drone root, the second +12
 * cents, with a 5 Hz pitch wobble of plus or minus 20 cents. Decays over 3 s, reverb send 0.6.
 */
export function spookyBell(ctx: BaseAudioContext, when: number, rig: SpookyRig, chord: ChordIndex): void {
  const t = spookyStart(ctx, when);
  const hz = midiToHz(chordRootMidi(chord) + 24);
  const env = ctx.createGain();
  const send = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(0.3, t + 0.005);
  env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + BELL_SECONDS);
  send.gain.value = 0.6;
  env.connect(rig.input);
  env.connect(send).connect(rig.reverbSend);

  const lfo = ctx.createOscillator();
  const lfoDepth = ctx.createGain();
  lfo.type = 'sine';
  lfo.frequency.value = 5;
  lfoDepth.gain.value = 20;
  lfo.connect(lfoDepth);
  start(rig, lfo, t, t + BELL_SECONDS + 0.05);
  for (const cents of [0, 12]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = hz;
    o.detune.value = cents;
    lfoDepth.connect(o.detune);
    g.gain.value = 0.5;
    o.connect(g).connect(env);
    start(rig, o, t, t + BELL_SECONDS + 0.05);
  }
}
