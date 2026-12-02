// Module Web Worker that runs the beat detector off the main thread (design, "Audio detection").
// Messages stay inside the browser: postMessage to this worker is not a network request.

import { detectBeats, type AudioBeatResult } from './beatCore';

export interface BeatWorkerRequest {
  id: number;
  samples: Float32Array;
  sampleRate: number;
}

export interface BeatWorkerResponse {
  id: number;
  result: AudioBeatResult | null;
  error?: string;
}

self.onmessage = (event: MessageEvent<BeatWorkerRequest>) => {
  const { id, samples, sampleRate } = event.data;
  let response: BeatWorkerResponse;
  try {
    response = { id, result: detectBeats(samples, sampleRate) };
  } catch (err) {
    response = { id, result: null, error: err instanceof Error ? err.message : String(err) };
  }
  (self as unknown as { postMessage(m: BeatWorkerResponse): void }).postMessage(response);
};
