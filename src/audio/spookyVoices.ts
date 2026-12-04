// Spooky beat voices, reverb and master limiter (Requirement 44, task 9.2): a playful-creepy loop with a
// music-box lead, pizzicato bass, an eerie pad, soft percussion and a wobbly bell.
// Only oscillators and seeded generated noise. No audio file, no sample, no recording, no vocal,
// no existing melody, no network. All values are the proposals of Open Question 19 and 20.
// Nothing here holds a BPM: the clap repeat takes the beat length from the caller.
import { mulberry32 } from './seededRandom';
import { chordMidi, chordRootMidi, midiToHz, type ChordIndex } from './spookySchedule';

export { mulberry32 };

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
const PAD_GAIN = 0.045;
const PAD_FADE_SECONDS = 0.6;
const BELL_SECONDS = 3;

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

/** Soft low thump: sine 100 Hz to 52 Hz in 0.07 s, level 0.7 (0.85 for an accent) down over 0.22 s. Not a boom. */
export function spookyKick(ctx: BaseAudioContext, when: number, rig: SpookyRig, accent = false): void {
  const t = spookyStart(ctx, when);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(100, t);
  osc.frequency.exponentialRampToValueAtTime(52, t + 0.07);
  gain.gain.setValueAtTime(accent ? 0.85 : 0.7, t);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.22);
  osc.connect(gain).connect(rig.input);
  start(rig, osc, t, t + 0.26);
}

function snapOnce(ctx: BaseAudioContext, t: number, rig: SpookyRig, scale: number): void {
  // A finger snap: a short band-passed noise body (1900 Hz) and a shorter bright crack (4000 Hz).
  const parts: [number, number, number, number][] = [
    // frequency, Q, level, decay seconds
    [1900, 3, 0.9, 0.035],
    [4000, 2, 0.45, 0.012],
  ];
  const dry = ctx.createGain();
  const send = ctx.createGain();
  dry.gain.value = 0.4 * scale;
  send.gain.value = 0.2 * scale;
  dry.connect(rig.input);
  send.connect(rig.reverbSend);
  for (const [hz, q, level, decay] of parts) {
    const src = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    src.buffer = rig.noise;
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = q;
    env.gain.setValueAtTime(level, t);
    env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + decay);
    src.connect(filter).connect(env);
    env.connect(dry);
    env.connect(send);
    rig.track(src);
    src.start(t, 0, 0.1);
  }
}

/**
 * Light snap (finger click) with a quieter echo half a beat later at 35 percent of the level.
 * `beatSeconds` is the beat length of the Working_BPM (60 / bpm).
 */
export function spookyClap(ctx: BaseAudioContext, when: number, rig: SpookyRig, beatSeconds: number): void {
  const t = spookyStart(ctx, when);
  snapOnce(ctx, t, rig, 1);
  snapOnce(ctx, t + beatSeconds / 2, rig, 0.35);
}

/** Soft tick: a 15 ms band-pass noise click at 5 kHz, dry only. */
export function spookyHihat(ctx: BaseAudioContext, when: number, rig: SpookyRig): void {
  const t = spookyStart(ctx, when);
  const tick = ctx.createBufferSource();
  const bp = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  tick.buffer = rig.noise;
  bp.type = 'bandpass';
  bp.frequency.value = 5000;
  bp.Q.value = 1.5;
  gain.gain.setValueAtTime(0.14, t);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.015);
  tick.connect(bp).connect(gain).connect(rig.input);
  rig.track(tick);
  tick.start(t, 0, 0.05);
}

/**
 * Eerie pad held for `durationSeconds`: the minor chord tones (root, third, fifth, one octave above
 * the chord root MIDI note) as two triangles each, detuned plus and minus 6 cents. A 4.8 Hz vibrato
 * of plus or minus 7 cents runs on all of them. They pass a low-pass filter at 900 Hz whose cutoff
 * moves slowly (0.07 Hz, plus or minus 350 Hz). It fades in over 0.6 s and out over 0.6 s at its
 * end, so the next chord (which fades in at that moment) crossfades with it and nothing retriggers
 * inside the chord.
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
  const fade = Math.min(PAD_FADE_SECONDS, durationSeconds / 2);
  const stopAt = end + fade + 0.05;
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(PAD_GAIN, t + fade);
  out.gain.setValueAtTime(PAD_GAIN, end);
  out.gain.linearRampToValueAtTime(0, end + fade);
  const send = ctx.createGain();
  send.gain.value = 0.3;
  out.connect(rig.input);
  out.connect(send).connect(rig.reverbSend);

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 900;
  lowpass.Q.value = 1.2;
  lowpass.connect(out);
  const sweep = ctx.createOscillator();
  const sweepDepth = ctx.createGain();
  sweep.frequency.value = 0.07;
  sweepDepth.gain.value = 350;
  sweep.connect(sweepDepth).connect(lowpass.frequency);
  start(rig, sweep, t, stopAt);

  const vibrato = ctx.createOscillator();
  const vibratoDepth = ctx.createGain();
  vibrato.frequency.value = 4.8;
  vibratoDepth.gain.value = 7; // cents, the target is `detune`
  vibrato.connect(vibratoDepth);
  start(rig, vibrato, t, stopAt);

  for (const midi of chordMidi(chord)) {
    const hz = midiToHz(midi + 12);
    for (const cents of [-6, 6]) {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = hz;
      o.detune.value = cents;
      vibratoDepth.connect(o.detune);
      g.gain.value = 0.5;
      o.connect(g).connect(lowpass);
      start(rig, o, t, stopAt);
    }
  }
}

/** Partials of the music box: frequency ratio, level, decay seconds, detune cents. */
const MUSIC_BOX_PARTIALS: readonly (readonly [number, number, number, number])[] = [
  [1, 0.6, 0.95, 0],
  [1, 0.4, 0.8, 7],
  [2.76, 0.3, 0.55, -3],
  [5.4, 0.1, 0.28, 4],
];
const MUSIC_BOX_GAIN = 0.2;
const MUSIC_BOX_SEND = 0.45;

/**
 * Music-box note: additive sines at 1, 2.76 and 5.4 times the fundamental (the fundamental twice,
 * the second 7 cents sharp, so it shimmers), 3 ms attack, 0.28 to 0.95 s decay by partial. A note
 * gets a fixed small detune from its pitch (plus or minus 3 cents). Reverb send 0.45 of the dry level.
 */
export function spookyMusicBox(ctx: BaseAudioContext, when: number, rig: SpookyRig, midi: number, velocity = 1): void {
  const t = spookyStart(ctx, when);
  const hz = midiToHz(midi);
  const pitchOffset = ((midi * 5) % 7) - 3;
  const out = ctx.createGain();
  const send = ctx.createGain();
  out.gain.value = MUSIC_BOX_GAIN * Math.max(0, Math.min(1, velocity));
  send.gain.value = MUSIC_BOX_SEND;
  out.connect(rig.input);
  out.connect(send).connect(rig.reverbSend);
  for (const [ratio, level, decay, cents] of MUSIC_BOX_PARTIALS) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = hz * ratio;
    o.detune.value = cents + pitchOffset;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + 0.003);
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + decay);
    o.connect(g).connect(out);
    start(rig, o, t, t + decay + 0.05);
  }
}

/**
 * Pizzicato bass note: a sawtooth through a low-pass filter whose cutoff falls from 1600 Hz to
 * 220 Hz in 0.12 s (the pluck), plus a sine on the fundamental. 4 ms attack, 0.28 s decay.
 */
export function spookyPizz(ctx: BaseAudioContext, when: number, rig: SpookyRig, midi: number, velocity = 1): void {
  const t = spookyStart(ctx, when);
  const hz = midiToHz(midi);
  const v = Math.max(0, Math.min(1, velocity));
  const out = ctx.createGain();
  out.gain.setValueAtTime(0, t);
  out.gain.linearRampToValueAtTime(0.4 * v, t + 0.004);
  out.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.28);
  out.connect(rig.input);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 2;
  filter.frequency.setValueAtTime(1600, t);
  filter.frequency.exponentialRampToValueAtTime(220, t + 0.12);
  filter.connect(out);
  const saw = ctx.createOscillator();
  const sawGain = ctx.createGain();
  saw.type = 'sawtooth';
  saw.frequency.value = hz;
  sawGain.gain.value = 0.6;
  saw.connect(sawGain).connect(filter);
  start(rig, saw, t, t + 0.33);
  const body = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  body.type = 'sine';
  body.frequency.value = hz;
  bodyGain.gain.value = 0.6;
  body.connect(bodyGain).connect(out);
  start(rig, body, t, t + 0.33);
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
