// Task 2.41: checks the committed synthetic test songs in test-assets/songs/ (read only, nothing is written).
// These songs have an exactly known tempo. They are an easier test than recorded music.
import { describe, expect, it } from 'vitest';

// The project has no @types/node, so the Node modules are loaded through a variable specifier and typed here.
const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = (await nodeImport('node:fs')) as {
  readFileSync(path: URL, encoding: 'utf8'): string;
  readFileSync(path: URL): Uint8Array & { toString(enc: string, s: number, e: number): string; readUInt16LE(o: number): number; readUInt32LE(o: number): number; readInt16LE(o: number): number };
};
const { createHash } = (await nodeImport('node:crypto')) as {
  createHash(alg: string): { update(d: Uint8Array): { digest(enc: string): string } };
};

const DIR = new URL('../test-assets/songs/', import.meta.url);
const at = (file: string) => new URL(file, DIR);

interface SongEntry {
  id: string;
  file: string;
  trueBpm: number;
  durationSeconds: number;
  beatsPerBar: number;
  firstBeatSeconds: number;
  beatTimes: number[];
  peakDbfs: number;
  bytes: number;
  settings: { swing: number; bars: number; patterns: { kick: string[] } };
}
interface Manifest { sampleRate: number; channels: number; bitDepth: number; songs: SongEntry[] }

const manifest: Manifest = JSON.parse(readFileSync(at('manifest.json'), 'utf8'));

// Recorded SHA-256 of each committed WAV. The generator writes files as a side effect of
// running, so it cannot render in memory; determinism is checked against these hashes.
// If the generator changes on purpose, rerun `npm run make-songs` and update them.
const RECORDED_SHA256: Record<string, string> = {
  'moss-lantern': 'fca8f2e00b9ca2300ba9ef95c65045909ec7033dd9d12ff04912db0825e1ed8c',
  'paper-comet': '7473b9ebbdb1344828b62069c90cb39ee2a00c614d3778ea612aca0c9d16ade9',
  'neon-orchard': '9fa207563093ac04e15331bd30c442d975afd44a7ca7b838d2ba0ea8f6d36361',
  'slow-tide-glass': '12f497b863bc3d5c8d1c2e3ed89fca52d0e5b1fdbfe476e323cad057e8821aac',
  'wobble-kettle': '19e0cbcc8eb263910207f558e60a29211e67b1c7c8a5406ab444c2ca6a37ce02',
};

function readWav(file: string) {
  const buf = readFileSync(at(file));
  const tag = (o: number) => buf.toString('ascii', o, o + 4);
  return {
    buf,
    riff: tag(0),
    wave: tag(8),
    fmt: tag(12),
    format: buf.readUInt16LE(20),
    channels: buf.readUInt16LE(22),
    sampleRate: buf.readUInt32LE(24),
    byteRate: buf.readUInt32LE(28),
    blockAlign: buf.readUInt16LE(32),
    bits: buf.readUInt16LE(34),
    dataTag: tag(36),
    dataBytes: buf.readUInt32LE(40),
    riffSize: buf.readUInt32LE(4),
    samples: (b => {
      const n = Math.floor((b.length - 44) / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = b.readInt16LE(44 + i * 2) / 32768;
      return out;
    })(buf),
  };
}

/** Time of 16th-step `s` with swing on the offbeat 8ths (same layout as the generator). */
function stepTime(s: number, bpm: number, swing: number): number {
  const beat = Math.floor(s / 4);
  const offsets = [0, swing / 2, swing, swing + (1 - swing) / 2];
  return (beat + offsets[s % 4]) * (60 / bpm);
}

function expectedKickTimes(song: SongEntry): number[] {
  const times: number[] = [];
  const pats = song.settings.patterns.kick;
  for (let bar = 0; bar < song.settings.bars; bar++) {
    const p = pats[bar % pats.length];
    for (let s = 0; s < 16; s++) {
      if (p[s] === 'x' || p[s] === 'X') times.push(stepTime(bar * 16 + s, song.trueBpm, song.settings.swing));
    }
  }
  return times;
}

/**
 * Onset estimate (seconds) near `t`: the first point where the 10 ms mean of |x| reaches 40% of its
 * maximum over [t - win, t + 2 * win]. The kick is a low sine, so a short window would ripple.
 */
function onsetNear(x: Float32Array, sr: number, t: number, win: number): number {
  const w = Math.max(1, Math.round(0.01 * sr));
  const lo = Math.max(0, Math.round((t - win) * sr));
  const hi = Math.min(x.length - w - 1, Math.round((t + 2 * win) * sr));
  const env = new Float64Array(hi - lo + 1);
  let acc = 0;
  for (let k = 0; k < w; k++) acc += Math.abs(x[lo + k]);
  let max = 0;
  for (let i = lo; i <= hi; i++) {
    env[i - lo] = acc / w;
    max = Math.max(max, env[i - lo]);
    acc += Math.abs(x[i + w]) - Math.abs(x[i]);
  }
  const first = env.findIndex(v => v >= 0.4 * max);
  return (lo + first) / sr;
}

describe('test songs (task 2.41)', () => {
  it('manifest lists at least 4 songs with a consistent format', () => {
    expect(manifest.songs.length).toBeGreaterThanOrEqual(4);
    expect(manifest.channels).toBe(1);
    expect(manifest.bitDepth).toBe(16);
  });

  for (const song of manifest.songs) {
    describe(song.id, () => {
      const wav = readWav(song.file);

      it('has a valid PCM WAV header matching the manifest', () => {
        expect(wav.riff).toBe('RIFF');
        expect(wav.wave).toBe('WAVE');
        expect(wav.fmt).toBe('fmt ');
        expect(wav.format).toBe(1);
        expect(wav.bits).toBe(16);
        expect(wav.bits).toBe(manifest.bitDepth);
        expect(wav.sampleRate).toBe(manifest.sampleRate);
        expect(wav.channels).toBe(manifest.channels);
        expect(wav.blockAlign).toBe(wav.channels * 2);
        expect(wav.byteRate).toBe(wav.sampleRate * wav.blockAlign);
        expect(wav.dataTag).toBe('data');
        expect(wav.dataBytes).toBe(wav.buf.length - 44);
        expect(wav.riffSize).toBe(wav.buf.length - 8);
        expect(wav.buf.length).toBe(song.bytes);
      });

      it('has the manifest duration, within 15 to 30 seconds', () => {
        const dur = wav.dataBytes / wav.byteRate;
        expect(Math.abs(dur - song.durationSeconds)).toBeLessThan(1e-3);
        expect(dur).toBeGreaterThanOrEqual(15);
        expect(dur).toBeLessThanOrEqual(30);
      });

      it('peaks below 0 dBFS and matches the manifest peak', () => {
        let peak = 0;
        for (const v of wav.samples) peak = Math.max(peak, Math.abs(v));
        const db = 20 * Math.log10(peak);
        expect(db).toBeLessThan(0);
        expect(Math.abs(db - song.peakDbfs)).toBeLessThan(0.05);
      });

      it('has manifest beat times spaced at 60/BPM', () => {
        const beat = 60 / song.trueBpm;
        expect(song.beatTimes.length).toBe(song.settings.bars * song.beatsPerBar);
        expect(song.beatTimes[0]).toBeCloseTo(song.firstBeatSeconds, 6);
        // Swing moves only the offbeat 8ths inside a beat; the beat grid itself stays even.
        song.beatTimes.forEach((t, n) => {
          expect(Math.abs(t - (song.firstBeatSeconds + n * beat))).toBeLessThan(2e-6);
        });
        expect(song.beatTimes[song.beatTimes.length - 1]).toBeLessThan(song.durationSeconds);
      });

      it('has kick onsets aligned with the manifest grid', () => {
        const kicks = expectedKickTimes(song);
        expect(kicks.length).toBeGreaterThan(0);
        const sr = wav.sampleRate;
        for (const t of kicks) {
          const found = onsetNear(wav.samples, sr, t, 0.04);
          expect(Math.abs(found - t)).toBeLessThanOrEqual(0.02);
        }
        // Every beat on the downbeat of a bar has a kick in these patterns.
        const barSec = (60 / song.trueBpm) * song.beatsPerBar;
        for (let bar = 0; bar < song.settings.bars; bar++) {
          expect(kicks.some(k => Math.abs(k - bar * barSec) < 1e-9)).toBe(true);
        }
      });

      it('is deterministic: bytes match the recorded SHA-256', () => {
        const hash = createHash('sha256').update(wav.buf).digest('hex');
        expect(hash).toBe(RECORDED_SHA256[song.id]);
      });
    });
  }
});
