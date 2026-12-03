// Pure beat-detection logic (stage M1, Requirements 14.1, 14.2, 14.4).
// No DOM, no network, no Web Worker: runs in Node on Float32Array input, and is the
// code the module worker (beatWorker.ts) executes. The audio never leaves memory.

import { beatTrack } from '@audio/beat';
import {
  AUDIO_CONFIDENCE_FULL,
  MOTION_BPM_MAX,
  MOTION_BPM_MIN,
  type TempoEstimate,
} from '../tempo/tempoTypes';

/** Audio longer than this is truncated to its first part before detection (design). */
export const MAX_ANALYSIS_SECONDS = 60;
/** Usable_Audio means at least this many seconds of decoded samples (glossary). */
export const USABLE_AUDIO_MIN_SECONDS = 1;
/** Shortest input the detector is run on. Shorter input gives no BPM. */
const MIN_DETECT_SECONDS = 2;

export interface AudioBeatResult {
  /** 60..180. */
  bpm: number;
  /** Seconds in clip time, ascending. */
  beatTimes: number[];
  /** Mapped to 0..1 with `mapAudioConfidence`. */
  confidence: number;
}

/**
 * Seam for the beat library (design Spike 2). `null` means the detector found no BPM.
 * Implemented by the module worker (`createWorkerDetector`) and by `directDetector`.
 */
export interface AudioBeatDetector {
  detect(samples: Float32Array, sampleRate: number): Promise<AudioBeatResult | null>;
  /** Releases the worker, if any. */
  dispose?(): void;
}

/** Maps the raw `@audio/beat` confidence to 0..1 (`clamp(raw / AUDIO_CONFIDENCE_FULL, 0, 1)`). */
export function mapAudioConfidence(raw: number): number {
  if (!Number.isFinite(raw)) return 0;
  return Math.min(1, Math.max(0, raw / AUDIO_CONFIDENCE_FULL));
}

/** First `MAX_ANALYSIS_SECONDS` of the samples (a view, not a copy). */
export function truncateForAnalysis(samples: Float32Array, sampleRate: number): Float32Array {
  const max = Math.floor(MAX_ANALYSIS_SECONDS * sampleRate);
  return samples.length > max ? samples.subarray(0, max) : samples;
}

/**
 * Averages the channels into one mono array. `maxSamples` limits the output length so a
 * long track is never mixed past the analysis window.
 */
export function mixToMono(channels: readonly Float32Array[], maxSamples = Infinity): Float32Array {
  if (channels.length === 0) return new Float32Array(0);
  const length = Math.min(Math.min(...channels.map((c) => c.length)), maxSamples);
  if (channels.length === 1) return channels[0].slice(0, length);
  const out = new Float32Array(length);
  const n = channels.length;
  for (let c = 0; c < n; c++) {
    const data = channels[c];
    for (let i = 0; i < length; i++) out[i] += data[i];
  }
  for (let i = 0; i < length; i++) out[i] /= n;
  return out;
}

/**
 * Runs `@audio/beat` `beatTrack` on mono samples. Returns null when there is no BPM:
 * too little audio, silence, or a BPM outside 60..180. Truncates to 60 seconds.
 */
export function detectBeats(samples: Float32Array, sampleRate: number): AudioBeatResult | null {
  if (!(sampleRate > 0) || samples.length < MIN_DETECT_SECONDS * sampleRate) return null;
  const data = truncateForAnalysis(samples, sampleRate);
  const r = beatTrack(data, { fs: sampleRate, minBpm: MOTION_BPM_MIN, maxBpm: MOTION_BPM_MAX });
  if (!r || !Number.isFinite(r.bpm) || r.bpm < MOTION_BPM_MIN || r.bpm > MOTION_BPM_MAX) return null;
  const beatTimes = Array.from(r.beats).filter((t) => Number.isFinite(t) && t >= 0);
  beatTimes.sort((a, b) => a - b);
  return { bpm: r.bpm, beatTimes, confidence: mapAudioConfidence(r.confidence) };
}

/** Detector that runs on the calling thread. For Node and tests, and as a fallback. */
export const directDetector: AudioBeatDetector = {
  detect: (samples, sampleRate) => Promise.resolve(detectBeats(samples, sampleRate)),
};

/** Builds the audio Tempo_Estimate of Requirement 14.2. */
export function toTempoEstimate(result: AudioBeatResult): TempoEstimate {
  return {
    bpm: result.bpm,
    beatTimes: result.beatTimes,
    accentPoints: [],
    source: 'audio',
    confidence: result.confidence,
  };
}
