// Task 2.28: tests for the audio beat detector wrapper (Cut-4).
// Requirements 14.1, 14.2, 14.4, 15.1, 15.3, 5.2. The worker is not tested in Node.
import { describe, expect, it } from 'vitest';
import {
  decodeClipAudio,
  detectBeats,
  detectSeparateAudioFile,
  directDetector,
  mapAudioConfidence,
  mixToMono,
  toTempoEstimate,
  truncateForAnalysis,
  MAX_ANALYSIS_SECONDS,
  SUPPORTED_AUDIO_FORMATS,
  type AudioBeatDetector,
  type AudioDecoder,
  type DecodedAudio,
} from '../src/audio/audioBeat';
import { AUDIO_CONFIDENCE_FULL } from '../src/tempo/tempoTypes';

// The project has no @types/node, so Node modules are loaded through a variable specifier.
const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const { readFileSync } = (await nodeImport('node:fs')) as {
  readFileSync(path: URL, encoding: 'utf8'): string;
  readFileSync(path: URL): Uint8Array;
};

const SONGS = new URL('../test-assets/songs/', import.meta.url);

interface SongEntry { id: string; file: string; trueBpm: number; alsoPlausibleBpm?: number }
const manifest: { songs: SongEntry[] } = JSON.parse(readFileSync(new URL('manifest.json', SONGS), 'utf8'));

/** Mono 16-bit PCM WAV to Float32Array. */
function readWavMono(file: string): { samples: Float32Array; sampleRate: number } {
  const bytes = readFileSync(new URL(file, SONGS));
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleRate = view.getUint32(24, true);
  const dataBytes = view.getUint32(40, true);
  const n = dataBytes / 2;
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) samples[i] = view.getInt16(44 + i * 2, true) / 32768;
  return { samples, sampleRate };
}

/** Click track: a short decaying noise burst on every beat. */
function clickTrack(bpm: number, seconds: number, sampleRate = 22050): Float32Array {
  const out = new Float32Array(Math.floor(seconds * sampleRate));
  const period = (60 / bpm) * sampleRate;
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  for (let t = 0; t * period < out.length; t++) {
    const start = Math.round(t * period);
    for (let i = 0; i < 400 && start + i < out.length; i++) out[start + i] = rnd() * Math.exp(-i / 80);
  }
  return out;
}

const file = (name = 'dance.mp4') => new File([new Uint8Array([1, 2, 3])], name, { type: 'video/mp4' });
const decoderOf = (audio: DecodedAudio): AudioDecoder => () => Promise.resolve(audio);
const failingDecoder = (message: string): AudioDecoder => () => Promise.reject(new Error(message));
const spyDetector = (): AudioBeatDetector & { calls: number } => {
  const d = { calls: 0, detect: () => { d.calls++; return Promise.resolve(null); } };
  return d;
};
const goodAudio = (seconds = 10): DecodedAudio => ({
  samples: new Float32Array(Math.floor(seconds * 22050)),
  sampleRate: 22050,
  durationSeconds: seconds,
});

describe('detectBeats on committed songs', () => {
  for (const song of manifest.songs) {
    it(`${song.id}: BPM near the true tempo, sorted beat times, confidence in 0..1`, () => {
      const { samples, sampleRate } = readWavMono(song.file);
      const r = detectBeats(samples, sampleRate);
      expect(r).not.toBeNull();
      const targets = [song.trueBpm, song.alsoPlausibleBpm].filter((x): x is number => x !== undefined);
      expect(targets.some((t) => Math.abs(r!.bpm - t) / t <= 0.03)).toBe(true);
      expect(r!.bpm).toBeGreaterThanOrEqual(60);
      expect(r!.bpm).toBeLessThanOrEqual(180);
      expect(r!.beatTimes.length).toBeGreaterThan(5);
      for (let i = 1; i < r!.beatTimes.length; i++) {
        expect(r!.beatTimes[i]).toBeGreaterThanOrEqual(r!.beatTimes[i - 1]);
      }
      expect(r!.confidence).toBeGreaterThanOrEqual(0);
      expect(r!.confidence).toBeLessThanOrEqual(1);
    });
  }
});

describe('detectBeats on synthetic click tracks', () => {
  for (const bpm of [90, 120, 133]) {
    it(`${bpm} BPM click track gives a BPM within 3 percent`, () => {
      const r = detectBeats(clickTrack(bpm, 20), 22050);
      expect(r).not.toBeNull();
      expect(Math.abs(r!.bpm - bpm) / bpm).toBeLessThanOrEqual(0.03);
      expect(r!.beatTimes.length).toBeGreaterThan(0);
      expect(r!.confidence).toBeGreaterThanOrEqual(0);
      expect(r!.confidence).toBeLessThanOrEqual(1);
    });
  }
});

describe('detectBeats no-BPM cases', () => {
  it('returns null for silence', () => {
    expect(detectBeats(new Float32Array(22050 * 10), 22050)).toBeNull();
  });
  it('returns null for input under 2 seconds and for a bad sample rate', () => {
    expect(detectBeats(clickTrack(120, 1.5), 22050)).toBeNull();
    expect(detectBeats(clickTrack(120, 5), 0)).toBeNull();
  });
});

describe('helpers', () => {
  it('mapAudioConfidence clamps to 0..1 and handles non-finite input', () => {
    expect(mapAudioConfidence(0)).toBe(0);
    expect(mapAudioConfidence(-1)).toBe(0);
    expect(mapAudioConfidence(AUDIO_CONFIDENCE_FULL)).toBe(1);
    expect(mapAudioConfidence(AUDIO_CONFIDENCE_FULL * 10)).toBe(1);
    expect(mapAudioConfidence(AUDIO_CONFIDENCE_FULL / 2)).toBeCloseTo(0.5, 10);
    expect(mapAudioConfidence(NaN)).toBe(0);
    expect(mapAudioConfidence(Infinity)).toBe(0);
  });

  it('truncateForAnalysis keeps the first 60 seconds only', () => {
    const sr = 100;
    const long = new Float32Array((MAX_ANALYSIS_SECONDS + 30) * sr);
    expect(truncateForAnalysis(long, sr).length).toBe(MAX_ANALYSIS_SECONDS * sr);
    const short = new Float32Array(5 * sr);
    expect(truncateForAnalysis(short, sr)).toBe(short);
  });

  it('mixToMono averages channels, limits length and handles no channels', () => {
    const mono = mixToMono([Float32Array.from([1, 2, 3]), Float32Array.from([3, 2, 1])]);
    expect(Array.from(mono)).toEqual([2, 2, 2]);
    expect(mixToMono([Float32Array.from([1, 2, 3, 4])], 2).length).toBe(2);
    expect(mixToMono([Float32Array.from([1, 2, 3, 4]), Float32Array.from([1, 2])]).length).toBe(2);
    expect(mixToMono([]).length).toBe(0);
  });

  it('toTempoEstimate builds an audio estimate', () => {
    const e = toTempoEstimate({ bpm: 100, beatTimes: [0, 0.6], confidence: 0.4 });
    expect(e).toEqual({ bpm: 100, beatTimes: [0, 0.6], accentPoints: [], source: 'audio', confidence: 0.4 });
  });

  it('directDetector matches detectBeats', async () => {
    const x = clickTrack(120, 12);
    expect(await directDetector.detect(x, 22050)).toEqual(detectBeats(x, 22050));
  });
});

describe('decodeClipAudio', () => {
  it('returns an audio estimate when detection succeeds (real song, fake decoder)', async () => {
    const { samples, sampleRate } = readWavMono('neon-orchard.wav');
    const out = await decodeClipAudio(file(), 'Clip A', {
      decoder: decoderOf({ samples, sampleRate, durationSeconds: samples.length / sampleRate }),
      detector: directDetector,
    });
    expect(out.status).toBe('estimate');
    if (out.status === 'estimate') {
      expect(out.estimate.source).toBe('audio');
      expect(Math.abs(out.estimate.bpm - 128) / 128).toBeLessThanOrEqual(0.03);
      expect(out.estimate.confidence).toBeGreaterThanOrEqual(0);
      expect(out.estimate.confidence).toBeLessThanOrEqual(1);
    }
  });

  it('decode failure names the Clip and the file and offers a separate file', async () => {
    const out = await decodeClipAudio(file('dance.mp4'), 'Clip B', {
      decoder: failingDecoder('EncodingError'),
      detector: directDetector,
    });
    expect(out.status).toBe('failed');
    if (out.status === 'failed') {
      expect(out.kind).toBe('decode-failed');
      expect(out.message).toContain('Clip B');
      expect(out.message).toContain('dance.mp4');
      expect(out.offerSeparateFile).toBe(true);
    }
  });

  it('under 1 second of audio is not usable and the detector is not run', async () => {
    const detector = spyDetector();
    const out = await decodeClipAudio(file(), 'Clip A', {
      decoder: decoderOf({ samples: new Float32Array(100), sampleRate: 22050, durationSeconds: 0.5 }),
      detector,
    });
    expect(out).toMatchObject({ status: 'failed', kind: 'no-usable-audio', offerSeparateFile: false });
    if (out.status === 'failed') {
      expect(out.message).toContain('Clip A');
      expect(out.message).toContain('dance.mp4');
    }
    expect(detector.calls).toBe(0);
  });

  it('silence falls through with no-bpm and names the Clip', async () => {
    const out = await decodeClipAudio(file(), 'Clip A', { decoder: decoderOf(goodAudio()), detector: directDetector });
    expect(out).toMatchObject({ status: 'failed', kind: 'no-bpm', offerSeparateFile: false });
    if (out.status === 'failed') expect(out.message).toContain('Clip A');
  });

  it('a detector returning null falls through with no-bpm', async () => {
    const out = await decodeClipAudio(file(), 'Clip B', { decoder: decoderOf(goodAudio()), detector: spyDetector() });
    expect(out).toMatchObject({ status: 'failed', kind: 'no-bpm' });
    if (out.status === 'failed') expect(out.message).toContain('Clip B');
  });

  it('a detector that throws gives no-bpm with the cause', async () => {
    const detector: AudioBeatDetector = { detect: () => Promise.reject(new Error('worker died')) };
    const out = await decodeClipAudio(file(), 'Clip A', { decoder: decoderOf(goodAudio()), detector });
    expect(out).toMatchObject({ status: 'failed', kind: 'no-bpm' });
    if (out.status === 'failed') expect(out.message).toContain('worker died');
  });
});

describe('detectSeparateAudioFile', () => {
  it('rejects an unsupported format naming the file and the supported formats, without decoding', async () => {
    let decoded = false;
    const out = await detectSeparateAudioFile(new File([new Uint8Array(4)], 'notes.txt', { type: 'text/plain' }), 'Clip A', {
      decoder: () => { decoded = true; return Promise.resolve(goodAudio()); },
      detector: directDetector,
    });
    expect(out).toMatchObject({ status: 'failed', kind: 'unsupported-format' });
    if (out.status === 'failed') {
      expect(out.message).toContain('notes.txt');
      for (const f of SUPPORTED_AUDIO_FORMATS) expect(out.message).toContain(f);
    }
    expect(decoded).toBe(false);
  });

  it('accepts an audio file by extension when the MIME type is empty', async () => {
    const { samples, sampleRate } = readWavMono('moss-lantern.wav');
    const out = await detectSeparateAudioFile(new File([new Uint8Array(4)], 'song.WAV'), 'Clip A', {
      decoder: decoderOf({ samples, sampleRate, durationSeconds: samples.length / sampleRate }),
      detector: directDetector,
    });
    expect(out.status).toBe('estimate');
  });

  it('decode failure keeps the Clip on the motion estimate and offers no further file', async () => {
    const out = await detectSeparateAudioFile(new File([new Uint8Array(4)], 'song.mp3', { type: 'audio/mpeg' }), 'Clip B', {
      decoder: failingDecoder('bad data'),
      detector: directDetector,
    });
    expect(out).toMatchObject({ status: 'failed', kind: 'decode-failed', offerSeparateFile: false });
    if (out.status === 'failed') {
      expect(out.message).toContain('song.mp3');
      expect(out.message).toContain('Clip B');
      expect(out.message).toContain('motion estimate');
    }
  });

  it('under 1 second and no BPM both fail with the file and Clip named', async () => {
    const f = new File([new Uint8Array(4)], 'short.ogg', { type: 'audio/ogg' });
    const short = await detectSeparateAudioFile(f, 'Clip A', {
      decoder: decoderOf({ samples: new Float32Array(10), sampleRate: 22050, durationSeconds: 0.2 }),
      detector: directDetector,
    });
    expect(short).toMatchObject({ status: 'failed', kind: 'no-usable-audio' });
    const silent = await detectSeparateAudioFile(f, 'Clip A', { decoder: decoderOf(goodAudio()), detector: directDetector });
    expect(silent).toMatchObject({ status: 'failed', kind: 'no-bpm' });
    if (short.status === 'failed') expect(short.message).toContain('short.ogg');
  });
});
