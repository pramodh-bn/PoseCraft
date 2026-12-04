// Audio decoding and beat detection (stage M1, cuttable cut order 4; Requirements
// 14, 15, 5.2, 5.3, 2.2). Decoding reads the File locally and uses decodeAudioData.
// Detection runs behind the AudioBeatDetector interface, in a module Web Worker in the
// browser. No audio is sent anywhere: no fetch, XMLHttpRequest, WebSocket or sendBeacon.

import type { TempoEstimate } from '../tempo/tempoTypes';
import {
  MAX_ANALYSIS_SECONDS,
  USABLE_AUDIO_MIN_SECONDS,
  mixToMono,
  toTempoEstimate,
  type AudioBeatDetector,
  type AudioBeatResult,
} from './beatCore';
import type { BeatWorkerRequest, BeatWorkerResponse } from './beatWorker';

export {
  MAX_ANALYSIS_SECONDS,
  USABLE_AUDIO_MIN_SECONDS,
  detectBeats,
  directDetector,
  mapAudioConfidence,
  mixToMono,
  toTempoEstimate,
  truncateForAnalysis,
  type AudioBeatDetector,
  type AudioBeatResult,
} from './beatCore';

/** Sample rate the browser decodes to, as in the Spike 2 measurements. */
const DECODE_SAMPLE_RATE = 44100;

/** Formats named in the unsupported-format message (Requirement 5.3). */
export const SUPPORTED_AUDIO_FORMATS = ['WAV', 'MP3', 'M4A or AAC', 'OGG', 'FLAC', 'WebM'] as const;

const AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm', 'weba'];

/** Mono audio ready for detection. `samples` holds at most the first 60 seconds. */
export interface DecodedAudio {
  samples: Float32Array;
  sampleRate: number;
  /** Duration of the whole decoded track, before truncation. */
  durationSeconds: number;
}

/** Decodes the bytes of an audio or video file. Rejects when the browser cannot decode them. */
export type AudioDecoder = (bytes: ArrayBuffer, offsetSeconds?: number) => Promise<DecodedAudio>;

/** Browser decoder: `decodeAudioData` on a context that does not start any audio output. */
export const browserDecoder: AudioDecoder = async (bytes, offsetSeconds = 0) => {
  const ctx = new OfflineAudioContext(1, 1, DECODE_SAMPLE_RATE);
  const buffer = await ctx.decodeAudioData(bytes);
  // A trimmed Clip analyses only the audio from its trim start on (48.5), so beat times are in Trimmed_Clip time.
  const skip = Math.min(buffer.length, Math.max(0, Math.floor(offsetSeconds * buffer.sampleRate)));
  const channels: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c).subarray(skip));
  return {
    samples: mixToMono(channels, Math.floor(MAX_ANALYSIS_SECONDS * buffer.sampleRate)),
    sampleRate: buffer.sampleRate,
    durationSeconds: (buffer.length - skip) / buffer.sampleRate,
  };
};

export type AudioFailureKind = 'decode-failed' | 'unsupported-format' | 'no-usable-audio' | 'no-bpm';

export type AudioOutcome =
  | { status: 'estimate'; estimate: TempoEstimate }
  | {
      status: 'failed';
      kind: AudioFailureKind;
      /** Message to show until the user dismisses it or starts a new action (5.6). */
      message: string;
      /** True when the panel should offer a separate audio file input (15.1). */
      offerSeparateFile: boolean;
    };

export interface AudioDeps {
  decoder?: AudioDecoder;
  detector: AudioBeatDetector;
  /** Seconds of the file to skip (the trim start of a trimmed Clip, 48.5). Default 0. */
  offsetSeconds?: number;
}

function failure(kind: AudioFailureKind, message: string, offerSeparateFile = false): AudioOutcome {
  return { status: 'failed', kind, message, offerSeparateFile };
}

function causeOf(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  return text ? ` (${text})` : '';
}

/** Message of Requirement 5.3: names the file and the supported formats. */
export function unsupportedFormatMessage(fileName: string): string {
  return `"${fileName}" is not a supported audio file. Supported formats: ${SUPPORTED_AUDIO_FORMATS.join(', ')}.`;
}

/** True when the file looks like audio by MIME type or extension. */
export function looksLikeAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
  if (file.type.startsWith('audio/')) return true;
  const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
  return file.type === '' && AUDIO_EXTENSIONS.includes(ext);
}

async function decodeFile(file: File, decoder: AudioDecoder, offsetSeconds = 0): Promise<DecodedAudio> {
  const bytes = await file.arrayBuffer(); // local read, no network
  return offsetSeconds > 0 ? decoder(bytes, offsetSeconds) : decoder(bytes);
}

async function runDetector(
  audio: DecodedAudio,
  clipName: string,
  detector: AudioBeatDetector,
): Promise<AudioOutcome> {
  let result: AudioBeatResult | null;
  try {
    result = await detector.detect(audio.samples, audio.sampleRate);
  } catch (err) {
    return failure('no-bpm', `Beat detection failed for ${clipName}${causeOf(err)}. Using the next tempo source.`);
  }
  if (!result) {
    return failure('no-bpm', `No beat was found in the audio of ${clipName}. Using the next tempo source.`);
  }
  return { status: 'estimate', estimate: toTempoEstimate(result) };
}

/**
 * Decodes the clip's own audio track (14.1) and returns the audio Tempo_Estimate (14.2).
 * Decode failure names the Clip and the file and offers a separate file (15.1, 5.2).
 * No BPM falls through to the next source and names the Clip (14.4).
 * `clipName` is the label shown to the user, for example "Clip A".
 */
export async function decodeClipAudio(
  file: File,
  clipName: string,
  deps: AudioDeps,
): Promise<AudioOutcome> {
  let audio: DecodedAudio;
  try {
    audio = await decodeFile(file, deps.decoder ?? browserDecoder, deps.offsetSeconds ?? 0);
  } catch (err) {
    return failure(
      'decode-failed',
      `Could not decode the audio of ${clipName} (file "${file.name}")${causeOf(err)}. You can choose a separate audio file for ${clipName}.`,
      true,
    );
  }
  if (audio.durationSeconds < USABLE_AUDIO_MIN_SECONDS) {
    return failure(
      'no-usable-audio',
      `${clipName} (file "${file.name}") has less than ${USABLE_AUDIO_MIN_SECONDS} second of audio. Using the next tempo source.`,
    );
  }
  return runDetector(audio, clipName, deps.detector);
}

/**
 * Separate audio file for a Clip whose own track could not be decoded (15.2, 15.3).
 * Any failure leaves the Clip on the motion estimate.
 */
export async function detectSeparateAudioFile(
  file: File,
  clipName: string,
  deps: AudioDeps,
): Promise<AudioOutcome> {
  if (!looksLikeAudioFile(file)) {
    return failure('unsupported-format', unsupportedFormatMessage(file.name));
  }
  let audio: DecodedAudio;
  try {
    audio = await decodeFile(file, deps.decoder ?? browserDecoder);
  } catch (err) {
    return failure(
      'decode-failed',
      `Could not decode the audio file "${file.name}" for ${clipName}${causeOf(err)}. ${clipName} stays on the motion estimate.`,
    );
  }
  if (audio.durationSeconds < USABLE_AUDIO_MIN_SECONDS) {
    return failure(
      'no-usable-audio',
      `The audio file "${file.name}" for ${clipName} is shorter than ${USABLE_AUDIO_MIN_SECONDS} second. ${clipName} stays on the motion estimate.`,
    );
  }
  return runDetector(audio, clipName, deps.detector);
}

/**
 * Detector backed by a module Web Worker (design "Audio detection"). The samples are
 * copied to the worker, so the caller's array stays valid. Call `dispose()` when done.
 */
export function createWorkerDetector(): AudioBeatDetector {
  let worker: Worker | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve(r: AudioBeatResult | null): void; reject(e: Error): void }>();

  const failAll = (message: string) => {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  };

  const ensure = (): Worker => {
    if (worker) return worker;
    const w = new Worker(new URL('./beatWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (event: MessageEvent<BeatWorkerResponse>) => {
      const { id, result, error } = event.data;
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(result);
    };
    w.onerror = (event) => {
      failAll(event.message || 'The beat worker failed');
      w.terminate();
      worker = null;
    };
    worker = w;
    return w;
  };

  return {
    detect(samples, sampleRate) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        const copy = samples.slice();
        const request: BeatWorkerRequest = { id, samples: copy, sampleRate };
        try {
          ensure().postMessage(request, [copy.buffer]);
        } catch (err) {
          pending.delete(id);
          reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    },
    dispose() {
      failAll('The beat detector was disposed');
      worker?.terminate();
      worker = null;
    },
  };
}
