// Spooky beat voices, reverb and master limiter (Requirement 44, task 9.2): a gothic rock-organ sound
// with a pipe organ, a pumping bass, heavy rock drums and a cathedral reverb.
// Only oscillators and seeded generated noise. No audio file, no sample, no recording, no vocal,
// no existing melody, no network.
// Nothing here holds a BPM: durations come in from the schedule.
import { mulberry32 } from './seededRandom';
import { CHORD_ROOTS, chordMidi, midiToHz, stabMidi, type ChordIndex } from './spookySchedule';

export { mulberry32 };

const MIN_GAIN = 0.001;
/** Peak ceiling of the shaper: 10^(-1/20) is 0.8913, so 0.891 stays under -1 dBFS (44.13). */
export const SPOOKY_PEAK_CEILING = 0.891;
export const NOISE_SEED = 0x5eed00ff;
export const REVERB_SEEDS: readonly [number, number] = [0x5eed0001, 0x5eed0002];
/** Cathedral reverb: the generated-noise impulse falls to zero at 4 s (a long 3 to 4 s tail). */
export const REVERB_SECONDS = 4;
const NOISE_SECONDS = 0.5;
/** The DynamicsCompressorNode delays its output by this much (Chromium look-ahead). Voices start earlier by it. */
export const COMPRESSOR_LATENCY_SECONDS = 0.006;
/** Fade of the final bus gain on stop, seek and style change. Well inside 100 ms (44.14). */
export const SPOOKY_FADE_OUT_SECONDS = 0.01;

/** 0.5 s of seeded white noise for the snare, hi-hat and crash. Built in memory, no file. */
export function createSpookyNoise(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * NOISE_SECONDS));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const rand = mulberry32(NOISE_SEED);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = rand() * 2 - 1;
  return buffer;
}

/**
 * Stereo cathedral impulse: seeded noise with an exponential decay (about -60 dB at the end) that
 * fades to zero at 4 s, darkened over time by a one-pole low-pass whose cutoff falls along the tail.
 */
export function createReverbImpulse(ctx: BaseAudioContext): AudioBuffer {
  const n = Math.max(2, Math.floor(REVERB_SECONDS * ctx.sampleRate));
  const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const rand = mulberry32(REVERB_SEEDS[ch]);
    const data = buffer.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < n; i++) {
      const x = i / n;
      const k = 0.6 - 0.52 * x; // low-pass coefficient: dull at the start, very dark at the end
      y += ((rand() * 2 - 1) - y) * k;
      data[i] = y * Math.exp(-6.9 * x) * (1 - x);
    }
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
  /** Organ voices connect here. The tremulant moves its gain. It feeds `input` and the reverb. */
  readonly organ: GainNode;
  /** Final bus gain, after compressor and shaper. Ramping it to 0 silences everything. */
  readonly output: GainNode;
  /** Seeded noise shared by snare, hi-hat and crash. */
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
 * Trim in front of the compressor. The compressor has automatic makeup gain, so a hot input is
 * squashed flat against the limiter. With the trim the loud hits reach the compressor and the rest passes.
 */
const PRE_COMPRESSOR_TRIM = 0.6;
/** Tremulant: a slow 2.1 Hz swell of plus or minus 16 percent of the organ level (an unsettled wobble). */
const TREMULANT_HZ = 2.1;
const ORGAN_BUS_LEVEL = 0.8;
const TREMULANT_DEPTH = 0.16;
/** Low-pass of the organ bus: the organ and reed lose their top end, so the sound is dull and gloomy. */
const ORGAN_LOWPASS_HZ = 1500;
/** Share of the organ that goes to the reverb. The cathedral is mostly wet. */
const ORGAN_REVERB_SEND = 0.85;

/**
 * Builds: dry input, the organ bus (with tremulant) and the reverb send (through a ConvolverNode) into
 * a DynamicsCompressorNode (-6 dB, knee 0, ratio 20, attack 3 ms, release 100 ms), then a
 * WaveShaperNode with `0.891 * tanh(x)`, then the bus gain, then `destination`. The shaper keeps the
 * output strictly below 0.891 whatever the voices add up to (44.13).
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
  input.gain.value = PRE_COMPRESSOR_TRIM;
  reverbSend.gain.value = PRE_COMPRESSOR_TRIM;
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

  const organ = ctx.createGain();
  organ.gain.value = ORGAN_BUS_LEVEL;
  const organSend = ctx.createGain();
  organSend.gain.value = ORGAN_REVERB_SEND;
  const tremulant = ctx.createOscillator();
  const tremulantDepth = ctx.createGain();
  tremulant.frequency.value = TREMULANT_HZ;
  tremulantDepth.gain.value = TREMULANT_DEPTH;
  tremulant.connect(tremulantDepth).connect(organ.gain);
  const organLowpass = ctx.createBiquadFilter();
  organLowpass.type = 'lowpass';
  organLowpass.frequency.value = ORGAN_LOWPASS_HZ;
  organLowpass.Q.value = 0.5;
  organ.connect(organLowpass);
  organLowpass.connect(input);
  organLowpass.connect(organSend).connect(reverbSend);

  input.connect(compressor);
  reverbSend.connect(convolver);
  convolver.connect(compressor);
  compressor.connect(shaper);
  shaper.connect(output);
  output.connect(destination);

  const live = new Set<AudioScheduledSourceNode>();
  const rig: SpookyRig = {
    input,
    reverbSend,
    organ,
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
      for (const n of [input, reverbSend, organ, organLowpass, organSend, tremulantDepth, convolver, compressor, shaper, output]) {
        try { n.disconnect(); } catch { /* already disconnected */ }
      }
    },
  };
  rig.track(tremulant);
  tremulant.start();
  return rig;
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

/** Looped noise source for a voice, started at `t` and stopped at `stopAt`. */
function noiseSource(ctx: BaseAudioContext, rig: SpookyRig, t: number, stopAt: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = rig.noise;
  src.loop = true;
  rig.track(src);
  src.start(t);
  src.stop(stopAt);
  return src;
}

/** Heavy kick: a sine from 160 Hz to 48 Hz in 0.07 s at level 0.65 (0.75 for an accent) over 0.3 s, plus a short beater click. */
export function spookyKick(ctx: BaseAudioContext, when: number, rig: SpookyRig, accent = false): void {
  const t = spookyStart(ctx, when);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(accent ? 190 : 160, t);
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.07);
  gain.gain.setValueAtTime(accent ? 0.9 : 0.8, t);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.3);
  osc.connect(gain).connect(rig.input);
  start(rig, osc, t, t + 0.34);

  const click = noiseSource(ctx, rig, t, t + 0.02);
  const bp = ctx.createBiquadFilter();
  const env = ctx.createGain();
  bp.type = 'bandpass';
  bp.frequency.value = 2600;
  bp.Q.value = 0.8;
  env.gain.setValueAtTime(0.35, t);
  env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.012);
  click.connect(bp).connect(env).connect(rig.input);
}

/**
 * Big snare for a clap event (beats 2 and 4): a band-passed noise body, a bright crack and a 200 Hz
 * triangle shell, with a large send into the 3.5 s reverb so the hit rings like a cathedral.
 */
export function spookySnare(ctx: BaseAudioContext, when: number, rig: SpookyRig): void {
  const t = spookyStart(ctx, when);
  const dry = ctx.createGain();
  const send = ctx.createGain();
  dry.gain.value = 1.25;
  send.gain.value = 0.8;
  dry.connect(rig.input);
  dry.connect(send).connect(rig.reverbSend);

  const parts: [number, number, number, number][] = [
    // band-pass Hz, Q, level, decay seconds
    [1800, 0.7, 0.9, 0.22],
    [5000, 0.8, 0.6, 0.1],
    [900, 0.9, 0.6, 0.12],
  ];
  for (const [hz, q, level, decay] of parts) {
    const src = noiseSource(ctx, rig, t, t + decay + 0.05);
    const filter = ctx.createBiquadFilter();
    const env = ctx.createGain();
    filter.type = 'bandpass';
    filter.frequency.value = hz;
    filter.Q.value = q;
    env.gain.setValueAtTime(level, t);
    env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + decay);
    src.connect(filter).connect(env).connect(dry);
  }
  const shell = ctx.createOscillator();
  const shellEnv = ctx.createGain();
  shell.type = 'triangle';
  shell.frequency.setValueAtTime(230, t);
  shell.frequency.exponentialRampToValueAtTime(160, t + 0.08);
  shellEnv.gain.setValueAtTime(0.7, t);
  shellEnv.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.14);
  shell.connect(shellEnv).connect(dry);
  start(rig, shell, t, t + 0.18);
}

/** Closed hi-hat: high-passed noise (7.5 kHz) at level 0.4 that falls in 35 ms. Dry only. */
export function spookyHihat(ctx: BaseAudioContext, when: number, rig: SpookyRig): void {
  const t = spookyStart(ctx, when);
  const src = noiseSource(ctx, rig, t, t + 0.06);
  const hp = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  hp.type = 'highpass';
  hp.frequency.value = 6500;
  gain.gain.setValueAtTime(0.3, t);
  gain.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.035);
  src.connect(hp).connect(gain).connect(rig.input);
}

/** Crash cymbal at a phrase start: high-passed noise (4.5 kHz) at level 0.4 over 2.4 s, a quarter of it sent to the reverb. */
export function spookyCrash(ctx: BaseAudioContext, when: number, rig: SpookyRig): void {
  const t = spookyStart(ctx, when);
  const decay = 2.4;
  const src = noiseSource(ctx, rig, t, t + decay + 0.1);
  const hp = ctx.createBiquadFilter();
  const env = ctx.createGain();
  const send = ctx.createGain();
  hp.type = 'highpass';
  hp.frequency.value = 3200;
  env.gain.setValueAtTime(0.75, t);
  env.gain.exponentialRampToValueAtTime(0.14, t + 0.25);
  env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + decay);
  send.gain.value = 0.25;
  src.connect(hp).connect(env);
  env.connect(rig.input);
  env.connect(send).connect(rig.reverbSend);
}

/**
 * Organ stops as multiples of the fundamental: 16', 8', 4' and 2' are 0.5, 1, 2 and 4, then the
 * mixture (the 12th, the 19th and the 22nd above the 8': 3, 6 and 8 times). `level` is the share of
 * each stop in the sound.
 */
export const ORGAN_STOPS: readonly { name: string; ratio: number; level: number }[] = [
  { name: "16'", ratio: 0.5, level: 0.8 },
  { name: "8'", ratio: 1, level: 1 },
  { name: "4'", ratio: 2, level: 0.6 },
  { name: "2'", ratio: 4, level: 0.3 },
  { name: 'mixture 3', ratio: 3, level: 0.18 },
  { name: 'mixture 6', ratio: 6, level: 0.12 },
  { name: 'mixture 8', ratio: 8, level: 0.07 },
];
/** Chorus: two copies of each note, detuned by plus and minus this many cents. */
const ORGAN_DETUNE_CENTS = 5;
/** Near-instant attack and short release of an organ note. Full sustain in between. */
const ORGAN_ATTACK_SECONDS = 0.002;
const ORGAN_RELEASE_SECONDS = 0.09;

const waveCache = new WeakMap<BaseAudioContext, PeriodicWave>();
const reedWaveCache = new WeakMap<BaseAudioContext, PeriodicWave>();

/**
 * Reed (trumpet-like) wave for the riff, at half the note frequency like the flue wave. The 16' and 8'
 * stops carry the body, and the odd harmonics of the 8' (3rd, 5th, 7th ... 13th, which are harmonics 6, 10, 14 ...
 * of this wave) are strong and fall slowly, so the tone is brassy and edgy. Pure additive sines, no sample.
 */
const REED_PARTIALS: readonly (readonly [number, number])[] = [
  [1, 0.7], [2, 1], [4, 0.2], [6, 0.5], [10, 0.28], [14, 0.14], [18, 0.07], [22, 0.04], [26, 0.02],
];
function reedWave(ctx: BaseAudioContext): PeriodicWave {
  let wave = reedWaveCache.get(ctx);
  if (wave) return wave;
  const real = new Float32Array(27);
  const imag = new Float32Array(27);
  for (const [h, level] of REED_PARTIALS) imag[h] = level;
  wave = ctx.createPeriodicWave(real, imag);
  reedWaveCache.set(ctx, wave);
  return wave;
}

/** The 32' pedal stop: a sine at this multiple of the played fundamental (two octaves below the 8'). */
export const PEDAL_RATIO = 0.25;
/** The pedal is low-passed at this frequency so it stays a clean, soft rumble. */
const PEDAL_LOWPASS_HZ = 140;

/**
 * Additive organ wave: one oscillator at half the note frequency (the 16' pitch) whose harmonics
 * 1, 2, 4, 8, 6, 12 and 16 are the stops above (ratio times 2). Pure additive sines, no sample.
 */
function organWave(ctx: BaseAudioContext): PeriodicWave {
  let wave = waveCache.get(ctx);
  if (wave) return wave;
  const real = new Float32Array(17);
  const imag = new Float32Array(17);
  for (const stop of ORGAN_STOPS) imag[Math.round(stop.ratio * 2)] = stop.level;
  wave = ctx.createPeriodicWave(real, imag);
  waveCache.set(ctx, wave);
  return wave;
}

/**
 * One pipe-organ note on all stops, held for `durationSeconds` at full sustain with a 2 ms attack
 * and a 90 ms release. Two copies detuned by plus and minus 5 cents give the chorus. It plays into
 * the organ bus, which holds the tremulant and the cathedral send.
 */
export function organNote(
  ctx: BaseAudioContext,
  when: number,
  rig: SpookyRig,
  midi: number,
  durationSeconds: number,
  level: number,
  reed = false,
  attack = ORGAN_ATTACK_SECONDS,
  release = ORGAN_RELEASE_SECONDS,
): void {
  if (!(durationSeconds > 0)) return;
  const t = spookyStart(ctx, when);
  const end = t + durationSeconds;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(level, t + attack);
  env.gain.setValueAtTime(level, Math.max(end, t + attack));
  env.gain.linearRampToValueAtTime(0, Math.max(end, t + attack) + release);
  env.connect(rig.organ);
  const hz = midiToHz(midi) / 2;
  const wave = reed ? reedWave(ctx) : organWave(ctx);
  for (const cents of [-ORGAN_DETUNE_CENTS, ORGAN_DETUNE_CENTS]) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.setPeriodicWave(wave);
    o.frequency.value = hz;
    o.detune.value = cents;
    g.gain.value = 0.5;
    o.connect(g).connect(env);
    start(rig, o, t, end + release + 0.05);
  }
}

/** Notes of a chord voicing: the chord tones and the root one octave higher. */
function voicing(chord: ChordIndex): number[] {
  const tones = chordMidi(chord);
  return [...tones, tones[0] + 12];
}

const CHORD_NOTE_LEVEL = 0.085;
const STAB_NOTE_LEVEL = 0.075;
const RIFF_LEVEL = 0.26;
/** The riff sounds this many semitones lower than written: a darker, more mournful register. */
const RIFF_TRANSPOSE = -12;
/** Attack as the organ (the onset must land on the grid within 1 ms) and a long release, so notes fade into the reverb. */
const RIFF_ATTACK_SECONDS = ORGAN_ATTACK_SECONDS;
const RIFF_RELEASE_SECONDS = 0.28;
const PAD_LEVEL = 0.03;
const BELL_LEVEL = 0.2;
const BASS_LEVEL = 0.15;
const PEDAL_LEVEL = 0.28;

/**
 * 32' pedal stop under a chord: a clean sine at 0.25 times the fundamental of the chord root (the root in
 * the organ chord register), low-passed, with the same 2 ms attack and 90 ms release as the organ.
 */
function pedalNote(ctx: BaseAudioContext, when: number, rig: SpookyRig, chord: ChordIndex, durationSeconds: number): void {
  if (!(durationSeconds > 0)) return;
  const t = spookyStart(ctx, when);
  const end = t + durationSeconds;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(PEDAL_LEVEL, t + ORGAN_ATTACK_SECONDS);
  env.gain.setValueAtTime(PEDAL_LEVEL, Math.max(end, t + ORGAN_ATTACK_SECONDS));
  env.gain.linearRampToValueAtTime(0, Math.max(end, t + ORGAN_ATTACK_SECONDS) + ORGAN_RELEASE_SECONDS);
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = PEDAL_LOWPASS_HZ;
  lp.Q.value = 0.5;
  const o = ctx.createOscillator();
  o.type = 'sine';
  o.frequency.value = midiToHz(CHORD_ROOTS[chord] + 24) * PEDAL_RATIO;
  o.connect(lp).connect(env).connect(rig.organ);
  start(rig, o, t, end + ORGAN_RELEASE_SECONDS + 0.05);
}

/** Sustained organ chord: the voicing held for `durationSeconds` (2 bars) at full sustain, so it carries across the bars. */
export function spookyChord(
  ctx: BaseAudioContext,
  when: number,
  rig: SpookyRig,
  chord: ChordIndex,
  durationSeconds: number,
): void {
  for (const midi of voicing(chord)) organNote(ctx, when, rig, midi, durationSeconds, CHORD_NOTE_LEVEL);
  pedalNote(ctx, when, rig, chord, durationSeconds);
  thinPad(ctx, when, rig, chord, durationSeconds);
}

/**
 * Thin, high, dissonant pad over a chord: two soft sines a minor second apart (root + 3 octaves and
 * the note one semitone above), so they beat against each other. Slow swell in, slow fade out, low-passed,
 * and sent mostly to the reverb. Pure sines, no sample.
 */
function thinPad(ctx: BaseAudioContext, when: number, rig: SpookyRig, chord: ChordIndex, durationSeconds: number): void {
  if (!(durationSeconds > 0)) return;
  const t = spookyStart(ctx, when);
  const swell = Math.min(0.6, durationSeconds / 3);
  const end = t + durationSeconds;
  const env = ctx.createGain();
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(PAD_LEVEL, t + swell);
  env.gain.setValueAtTime(PAD_LEVEL, Math.max(end - swell, t + swell));
  env.gain.linearRampToValueAtTime(0, Math.max(end, t + 2 * swell));
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 1800;
  lp.Q.value = 0.5;
  const send = ctx.createGain();
  send.gain.value = 0.8;
  env.connect(lp);
  lp.connect(rig.input);
  lp.connect(send).connect(rig.reverbSend);
  const base = CHORD_ROOTS[chord] + 36;
  for (const midi of [base, base + 1]) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = midiToHz(midi);
    o.connect(env);
    start(rig, o, t, Math.max(end, t + 2 * swell) + 0.05);
  }
}

/** Bell partials as multiples of the strike note: a hum, the strike, a minor third (the gloomy bell tone), a fifth, then higher inharmonic partials. [ratio, level, decay seconds] */
export const BELL_PARTIALS: readonly (readonly [number, number, number])[] = [
  [0.5, 0.7, 3.2],
  [1, 1, 2.8],
  [1.19, 0.6, 2.2],
  [1.5, 0.35, 1.6],
  [2, 0.3, 1.2],
  [2.74, 0.15, 0.7],
];

/**
 * Low tolling bell (a death knell) on a bar downbeat: additive sines with a minor-third partial, struck
 * on the chord root one octave above the bass register, decaying over about 3 s into the reverb.
 */
export function spookyBell(ctx: BaseAudioContext, when: number, rig: SpookyRig, chord: ChordIndex, strong: boolean): void {
  const t = spookyStart(ctx, when);
  const base = midiToHz(CHORD_ROOTS[chord] + 12);
  const out = ctx.createGain();
  const send = ctx.createGain();
  out.gain.value = strong ? BELL_LEVEL : BELL_LEVEL * 0.65;
  send.gain.value = 0.9;
  out.connect(rig.input);
  out.connect(send).connect(rig.reverbSend);
  for (const [ratio, level, decay] of BELL_PARTIALS) {
    const o = ctx.createOscillator();
    const env = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = base * ratio;
    env.gain.setValueAtTime(level, t);
    env.gain.exponentialRampToValueAtTime(MIN_GAIN, t + decay);
    o.connect(env).connect(out);
    start(rig, o, t, t + decay + 0.05);
  }
}

/** Chord stab on a bar start: the chord plus a minor second and/or a tritone (a dissonant cluster), louder and short. */
export function spookyStab(ctx: BaseAudioContext, when: number, rig: SpookyRig, chord: ChordIndex, durationSeconds: number): void {
  for (const midi of [...stabMidi(chord), chordMidi(chord)[0] + 12]) organNote(ctx, when, rig, midi, durationSeconds, STAB_NOTE_LEVEL);
  spookyBell(ctx, when, rig, chord, true);
}

/** Riff note on the reed stop: the brassy wave with strong odd harmonics. */
export function spookyRiff(
  ctx: BaseAudioContext,
  when: number,
  rig: SpookyRig,
  midi: number,
  velocity: number,
  durationSeconds: number,
): void {
  organNote(
    ctx, when, rig, midi + RIFF_TRANSPOSE, durationSeconds, RIFF_LEVEL * Math.max(0, Math.min(1, velocity)), true,
    RIFF_ATTACK_SECONDS, RIFF_RELEASE_SECONDS,
  );
}

/**
 * Pumping bass note: a square wave through a low-pass filter whose cutoff falls from 800 Hz to 200 Hz
 * in 0.12 s, plus a sine on the fundamental (the organ pedal). Immediate attack, held for `durationSeconds`.
 */
export function spookyBass(
  ctx: BaseAudioContext,
  when: number,
  rig: SpookyRig,
  midi: number,
  velocity: number,
  durationSeconds: number,
): void {
  if (!(durationSeconds > 0)) return;
  const t = spookyStart(ctx, when);
  const end = t + durationSeconds;
  const hz = midiToHz(midi);
  const out = ctx.createGain();
  const level = BASS_LEVEL * Math.max(0, Math.min(1, velocity));
  out.gain.setValueAtTime(level, t);
  out.gain.setValueAtTime(level, end);
  out.gain.linearRampToValueAtTime(0, end + 0.03);
  out.connect(rig.input);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.Q.value = 3;
  filter.frequency.setValueAtTime(800, t);
  filter.frequency.exponentialRampToValueAtTime(200, t + 0.12);
  filter.connect(out);
  const square = ctx.createOscillator();
  const squareGain = ctx.createGain();
  square.type = 'square';
  square.frequency.value = hz;
  squareGain.gain.value = 0.4;
  square.connect(squareGain).connect(filter);
  start(rig, square, t, end + 0.08);
  const pedal = ctx.createOscillator();
  const pedalGain = ctx.createGain();
  pedal.type = 'sine';
  pedal.frequency.value = hz;
  pedalGain.gain.value = 0.8;
  pedal.connect(pedalGain).connect(out);
  start(rig, pedal, t, end + 0.08);
}
