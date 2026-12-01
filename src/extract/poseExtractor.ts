import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseFrame } from '../blend/types';
import { buildPoseFrame } from './mediapipeJoints';
import { MODEL_PATH, WASM_PATH } from './modelCheck';

/** Sample_Rate: frames per second extracted from each video (Requirement 4.2). */
export const SAMPLE_RATE = 30;

export interface ExtractionProgress { processed: number; total: number; }

/** One entry per sampled tick; null is a Missing_Frame (no pose detected). */
export interface RawClip { frames: (PoseFrame | null)[]; }

/**
 * Creates a Pose_Landmarker in VIDEO running mode using the locally served
 * model and wasm files (Requirements 1.4, 3.2, 4.1). Rejects with the
 * MediaPipe error if initialisation fails; the caller displays its message (Requirement 4.6).
 */
export async function createPoseLandmarker(): Promise<PoseLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  return PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
}

function seekTo(video: HTMLVideoElement, time: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('Video seek failed')); };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = time;
  });
}

/** Lets the event loop handle input and rendering between samples (Requirement 4.7). */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export class Pose_Extractor {
  /** Last timestamp given to MediaPipe; video mode needs strictly increasing values. */
  private lastTimestampMs = -1;

  constructor(private readonly landmarker: PoseLandmarker) {}

  /**
   * Samples `video` at SAMPLE_RATE by seeking (not real-time playback), reports
   * progress after every sample, and returns one PoseFrame | null per tick.
   * Records world and image landmarks for each detected frame (Requirement 4.5).
   */
  async extract(
    video: HTMLVideoElement,
    onProgress: (p: ExtractionProgress) => void,
  ): Promise<RawClip> {
    if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error('Video failed to load')), { once: true });
      });
    }
    video.pause();

    const total = Math.floor(video.duration * SAMPLE_RATE);
    const frames: (PoseFrame | null)[] = [];
    onProgress({ processed: 0, total });

    for (let i = 0; i < total; i++) {
      const time = i / SAMPLE_RATE;
      await seekTo(video, time);

      const timestampMs = Math.max(this.lastTimestampMs + 1, Math.round(time * 1000));
      this.lastTimestampMs = timestampMs;

      const result = this.landmarker.detectForVideo(video, timestampMs);
      const world = result.worldLandmarks[0];
      const image = result.landmarks[0];
      frames.push(world && image ? buildPoseFrame(world, image) : null);

      onProgress({ processed: i + 1, total });
      await yieldToEventLoop();
    }

    return { frames };
  }
}
