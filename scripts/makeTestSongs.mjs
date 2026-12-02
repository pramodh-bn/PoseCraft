#!/usr/bin/env node
/**
 * makeTestSongs.mjs: writes five short ORIGINAL synthetic songs to test-assets/songs/.
 *
 * IMPORTANT: these are synthetic songs whose true tempo is known exactly. They are a
 * precise check of tempo accuracy but an easier test than recorded music, and they do
 * NOT replace a real audio-bearing dance clip for the judged check.
 *
 * Everything is built from oscillators and seeded noise: no samples, no recordings, no
 * vocals, no existing melodies. The chords, bass lines and melodies below were written
 * for this project. Output is deterministic (fixed seed per song, no clock, no Math.random).
 * Dependency-free Node. Run with `npm run make-songs`.
 *
 * Songs: tempo (BPM) | feel
 *   Moss Lantern     92  straight (hip-hop pocket)
 *   Paper Comet     105  straight, syncopated bass (afrobeats-ish)
 *   Neon Orchard    128  four on the floor
 *   Slow Tide Glass 140  half-time, tempo-ambiguous (snare only on beat 3, so 70 BPM is also plausible)
 *   Wobble Kettle   112  swing (offbeat 8ths at 0.62 of the beat) and syncopated kick
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 22050; // lowered from 44100 so the set stays under 5 MB (recorded in the manifest)
const PEAK_TARGET = 0.89; // about -1 dBFS
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'test-assets', 'songs');

// ---------- song definitions ----------
// Drum patterns: one string of 16 sixteenth-steps per bar, cycled. 'x' hit, 'X' accent, '.' rest.
// Bass patterns: 'r' root, 'f' fifth, 'o' octave, '.' rest. Chords: one per bar, cycled, [semitones above key, quality].
// Melody: one entry per bar of the 4-bar phrase, tokens "step:semitonesAboveKey:lengthInSteps".
const SONGS = [
  {
    id: 'moss-lantern', name: 'Moss Lantern', bpm: 92, bars: 7, seed: 9201, swing: 0.5, feel: 'straight',
    keyMidi: 57, // A3
    chords: [[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']],
    kick: ['X..x..x...x.....', 'X.....x...x..x..'],
    snare: ['....X.......X...'], clap: [], hat: ['x.xxx.xxx.xxx.xx'],
    bass: ['r..r..f...r.o...', 'r.....f...r..f..'],
    melody: [
      ['0:12:4', '6:15:2', '8:19:4'],
      ['0:20:4', '8:19:2', '12:15:4'],
      ['0:17:4', '6:15:2', '8:12:6'],
      ['0:14:2', '4:15:2', '8:12:8'],
    ],
    melodyWave: 'triangle',
  },
  {
    id: 'paper-comet', name: 'Paper Comet', bpm: 105, bars: 8, seed: 10502, swing: 0.5, feel: 'straight, syncopated bass',
    keyMidi: 52, // E3
    chords: [[0, 'm'], [5, 'M'], [7, 'M'], [3, 'M']],
    kick: ['X.....x...x.....', 'X...x.......x...'],
    snare: [], clap: ['....x.......x...'], hat: ['x.x.x.x.x.x.x.xx'],
    bass: ['r..r..r...f..o..', 'r..r....f..r..f.'],
    melody: [
      ['2:19:2', '6:22:2', '10:24:4'],
      ['2:22:2', '6:19:2', '10:17:4'],
      ['2:19:2', '6:24:2', '10:26:4'],
      ['2:22:4', '8:19:4'],
    ],
    melodyWave: 'square',
  },
  {
    id: 'neon-orchard', name: 'Neon Orchard', bpm: 128, bars: 10, seed: 12803, swing: 0.5, feel: 'four on the floor',
    keyMidi: 50, // D3
    chords: [[0, 'm'], [10, 'M'], [8, 'M'], [7, 'M']],
    kick: ['X...x...x...x...'],
    snare: [], clap: ['....x.......x...'], hat: ['..x...x...x...x.', '..x...x...x.x.xx'],
    bass: ['.r.r.r.r.r.r.r.f'],
    melody: [
      ['0:19:2', '4:22:2', '8:24:2', '12:22:2'],
      ['0:21:2', '4:24:2', '8:26:4'],
      ['0:19:2', '4:22:2', '8:24:2', '12:26:2'],
      ['0:24:4', '8:22:4', '12:19:4'],
    ],
    melodyWave: 'saw',
  },
  {
    id: 'slow-tide-glass', name: 'Slow Tide Glass', bpm: 140, bars: 10, seed: 14004, swing: 0.5, feel: 'half-time (tempo-ambiguous: 140 or 70)',
    keyMidi: 46, // Bb2
    chords: [[0, 'm'], [0, 'm'], [8, 'M'], [10, 'M']],
    kick: ['X.......x.x.....', 'X.....x.........'],
    snare: ['........X.......'], clap: [], hat: ['x.x.x.x.x.x.x.x.', 'x.x.x.x.x.xxx.x.'],
    bass: ['r.......r.r.....', 'r.....f.........'],
    melody: [
      ['0:24:8', '8:22:8'],
      ['0:19:8', '8:22:4', '12:24:4'],
      ['0:27:8', '8:24:8'],
      ['0:22:12'],
    ],
    melodyWave: 'triangle',
  },
  {
    id: 'wobble-kettle', name: 'Wobble Kettle', bpm: 112, bars: 8, seed: 11205, swing: 0.62, feel: 'swing, syncopated kick',
    keyMidi: 55, // G3
    chords: [[0, 'M'], [5, 'M'], [0, 'M'], [7, 'M']],
    kick: ['X.....x...x.....', 'X..x......x..x..'],
    snare: ['....x.......x...'], clap: [], hat: ['x.xxx.xxx.xxx.xx'],
    bass: ['r.....f...r.....', 'r..r..o...f.....'],
    melody: [
      ['0:12:2', '2:16:2', '4:19:2', '8:16:4'],
      ['0:17:2', '2:21:2', '4:24:2', '8:21:4'],
      ['0:19:2', '2:16:2', '4:12:2', '8:16:4'],
      ['0:14:2', '2:17:2', '4:19:8'],
    ],
    melodyWave: 'square',
  },
];

// ---------- helpers ----------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const midiToHz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const TAU = Math.PI * 2;

function oscillator(wave, phase) {
  const p = phase - Math.floor(phase);
  switch (wave) {
    case 'saw': return 2 * p - 1;
    case 'square': return p < 0.5 ? 0.6 : -0.6;
    case 'triangle': return 4 * Math.abs(p - 0.5) - 1;
    default: return Math.sin(TAU * p);
  }
}

/** Time in seconds of 16th-step `s` (counted from song start), with swing applied to the offbeat 8ths. */
function stepTime(s, bpm, swing) {
  const beat = Math.floor(s / 4);
  const sub = s % 4;
  const offsets = [0, swing / 2, swing, swing + (1 - swing) / 2];
  return (beat + offsets[sub]) * (60 / bpm);
}

// ---------- voices (each adds into buffer `out`) ----------
function addKick(out, t0, vel) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor(0.32 * SAMPLE_RATE);
  let phase = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const f = 45 + 110 * Math.exp(-t * 28);
    phase += f / SAMPLE_RATE;
    out[start + i] += Math.sin(TAU * phase) * Math.exp(-t * 11) * vel * 0.95;
  }
}
function addSnare(out, t0, vel, rand) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor(0.22 * SAMPLE_RATE);
  let prev = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const n = rand() * 2 - 1;
    const hp = n - prev * 0.6;
    prev = n;
    const tone = Math.sin(TAU * 190 * t) * Math.exp(-t * 28);
    out[start + i] += (hp * Math.exp(-t * 20) * 0.55 + tone * 0.45) * vel;
  }
}
function addClap(out, t0, vel, rand) {
  for (const [dt, g] of [[0, 0.7], [0.012, 0.8], [0.026, 1]]) {
    const start = Math.floor((t0 + dt) * SAMPLE_RATE);
    const len = Math.floor(0.12 * SAMPLE_RATE);
    let prev = 0;
    for (let i = 0; i < len && start + i < out.length; i++) {
      const t = i / SAMPLE_RATE;
      const n = rand() * 2 - 1;
      const hp = n - prev * 0.5;
      prev = n;
      out[start + i] += hp * Math.exp(-t * (dt === 0.026 ? 22 : 90)) * 0.4 * g * vel;
    }
  }
}
function addHat(out, t0, vel, rand) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor(0.05 * SAMPLE_RATE);
  let prev = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const n = rand() * 2 - 1;
    const hp = n - prev * 0.95;
    prev = n;
    out[start + i] += hp * Math.exp(-t * 90) * 0.28 * vel;
  }
}
function addBass(out, t0, durSec, midi, vel) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor(durSec * SAMPLE_RATE);
  const hz = midiToHz(midi);
  let phase = 0;
  let lp = 0;
  const a = 1 - Math.exp(-TAU * 420 / SAMPLE_RATE);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    phase += hz / SAMPLE_RATE;
    lp += a * (oscillator('saw', phase) - lp);
    const env = Math.min(1, t / 0.006) * Math.exp(-t * 3.2) * Math.min(1, (durSec - t) / 0.02);
    out[start + i] += (lp * 0.5 + Math.sin(TAU * phase) * 0.5) * env * vel * 0.55;
  }
}
function addTone(out, t0, durSec, midi, wave, vel) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor((durSec + 0.08) * SAMPLE_RATE);
  const hz = midiToHz(midi);
  let phase = 0;
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    phase += hz / SAMPLE_RATE;
    const rel = t > durSec ? Math.max(0, 1 - (t - durSec) / 0.08) : 1;
    const env = Math.min(1, t / 0.01) * Math.exp(-t * 2.2) * rel;
    out[start + i] += oscillator(wave, phase) * env * vel;
  }
}
function addPad(out, t0, durSec, midis, vel) {
  const start = Math.floor(t0 * SAMPLE_RATE);
  const len = Math.floor(durSec * SAMPLE_RATE);
  const phases = midis.map(() => 0);
  for (let i = 0; i < len && start + i < out.length; i++) {
    const t = i / SAMPLE_RATE;
    const env = Math.min(1, t / 0.08) * Math.min(1, (durSec - t) / 0.08);
    let v = 0;
    midis.forEach((m, k) => {
      phases[k] += midiToHz(m) / SAMPLE_RATE;
      v += Math.sin(TAU * phases[k]);
    });
    out[start + i] += (v / midis.length) * env * vel;
  }
}

// ---------- rendering ----------
function renderSong(song) {
  const barSec = (4 * 60) / song.bpm;
  const totalSec = song.bars * barSec;
  const samples = Math.round(totalSec * SAMPLE_RATE);
  const buf = new Float32Array(samples);
  const rand = mulberry32(song.seed);
  const stepAt = (bar, s) => stepTime(bar * 16 + s, song.bpm, song.swing);
  const cycle = (arr, i) => arr[i % arr.length];

  for (let bar = 0; bar < song.bars; bar++) {
    const [chordRoot, quality] = cycle(song.chords, bar);
    const rootMidi = song.keyMidi + chordRoot;
    const third = quality === 'm' ? 3 : 4;
    // pad
    const padStart = stepAt(bar, 0);
    addPad(buf, padStart, barSec * 0.98, [rootMidi + 12, rootMidi + 12 + third, rootMidi + 19], 0.07);

    const kp = song.kick.length ? cycle(song.kick, bar) : '';
    const sp = song.snare.length ? cycle(song.snare, bar) : '';
    const cp = song.clap.length ? cycle(song.clap, bar) : '';
    const hp = cycle(song.hat, bar);
    const bp = cycle(song.bass, bar);
    for (let s = 0; s < 16; s++) {
      const t = stepAt(bar, s);
      if (kp[s] === 'x' || kp[s] === 'X') addKick(buf, t, kp[s] === 'X' ? 1 : 0.8);
      if (sp[s] === 'x' || sp[s] === 'X') addSnare(buf, t, sp[s] === 'X' ? 1 : 0.85, rand);
      if (cp[s] === 'x' || cp[s] === 'X') addClap(buf, t, 0.9, rand);
      if (hp[s] === 'x') addHat(buf, t, s % 4 === 0 ? 0.9 : 0.6, rand);
      const b = bp[s];
      if (b && b !== '.') {
        const semis = b === 'r' ? 0 : b === 'f' ? 7 : 12;
        let next = s + 1;
        while (next < 16 && bp[next] === '.') next++;
        const dur = Math.max(0.08, (next < 16 ? stepAt(bar, next) : stepAt(bar + 1, 0)) - t - 0.01);
        addBass(buf, t, dur, rootMidi - 12 + semis, 1);
      }
    }
    // melody: 4-bar phrase
    const phrase = song.melody[bar % song.melody.length];
    for (const tok of phrase) {
      const [st, semi, len] = tok.split(':').map(Number);
      const t = stepAt(bar, st);
      const end = len + st >= 16 ? stepAt(bar + 1, len + st - 16) : stepAt(bar, st + len);
      addTone(buf, t, Math.max(0.06, end - t - 0.01), song.keyMidi + 12 + semi - 12, song.melodyWave, song.melodyWave === 'triangle' ? 0.2 : 0.11);
    }
  }

  // short fade-out at the very end, then normalise to the peak target
  const fade = Math.floor(0.03 * SAMPLE_RATE);
  for (let i = 0; i < fade; i++) buf[samples - 1 - i] *= i / fade;
  let peak = 0;
  for (let i = 0; i < samples; i++) peak = Math.max(peak, Math.abs(buf[i]));
  const gain = PEAK_TARGET / peak;
  const pcm = new Int16Array(samples);
  let maxAbs = 0;
  for (let i = 0; i < samples; i++) {
    const v = Math.max(-32767, Math.min(32767, Math.round(buf[i] * gain * 32767)));
    pcm[i] = v;
    maxAbs = Math.max(maxAbs, Math.abs(v));
  }
  return { pcm, totalSec, barSec, gain, peakDbfs: 20 * Math.log10(maxAbs / 32768) };
}

function wavBytes(pcm) {
  const dataBytes = pcm.length * 2;
  const b = Buffer.alloc(44 + dataBytes);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataBytes, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SAMPLE_RATE, 24); b.writeUInt32LE(SAMPLE_RATE * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < pcm.length; i++) b.writeInt16LE(pcm[i], 44 + i * 2);
  return b;
}

// ---------- main ----------
mkdirSync(OUT_DIR, { recursive: true });
const manifest = {
  note: 'Synthetic songs whose true tempo is known exactly. A precise check of tempo accuracy but an easier test than recorded music. They do NOT replace a real audio-bearing dance clip for the judged check.',
  generator: 'scripts/makeTestSongs.mjs',
  sampleRate: SAMPLE_RATE,
  channels: 1,
  bitDepth: 16,
  songs: [],
};
let total = 0;
for (const song of SONGS) {
  const { pcm, totalSec, barSec, peakDbfs } = renderSong(song);
  const file = `${song.id}.wav`;
  const bytes = wavBytes(pcm);
  writeFileSync(join(OUT_DIR, file), bytes);
  total += bytes.length;
  const beatSec = 60 / song.bpm;
  const beatTimes = [];
  for (let n = 0; n < song.bars * 4; n++) beatTimes.push(Number((n * beatSec).toFixed(6)));
  manifest.songs.push({
    id: song.id,
    name: song.name,
    file,
    trueBpm: song.bpm,
    feel: song.feel,
    ...(song.id === 'slow-tide-glass' ? { alsoPlausibleBpm: song.bpm / 2 } : {}),
    durationSeconds: Number(totalSec.toFixed(4)),
    beatsPerBar: 4,
    firstBeatSeconds: 0,
    beatTimes,
    peakDbfs: Number(peakDbfs.toFixed(2)),
    bytes: bytes.length,
    settings: {
      seed: song.seed,
      swing: song.swing,
      bars: song.bars,
      barSeconds: Number(barSec.toFixed(6)),
      keyMidi: song.keyMidi,
      chords: song.chords.map(([semi, q]) => ({ semitonesAboveKey: semi, quality: q })),
      patterns: { kick: song.kick, snare: song.snare, clap: song.clap, hat: song.hat, bass: song.bass },
      melody: song.melody,
      melodyWave: song.melodyWave,
    },
  });
  console.log(`${file}: ${(bytes.length / 1024).toFixed(0)} KB, ${totalSec.toFixed(2)} s, ${song.bpm} BPM, peak ${peakDbfs.toFixed(2)} dBFS`);
}
writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`total WAV size: ${(total / 1048576).toFixed(2)} MB`);
if (total > 5 * 1048576) {
  console.error('Total exceeds 5 MB: lower SAMPLE_RATE or the bar counts.');
  process.exitCode = 1;
}
