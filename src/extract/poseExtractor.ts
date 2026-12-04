import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { PoseFrame } from '../blend/types';
import { buildPoseFrame } from './mediapipeJoints';
import { MODEL_PATH, WASM_PATH } from './modelCheck';

/** Sample_Rate: frames per second extracted from each video (Requirement 4.2). */
export const SAMPLE_RATE = 30;

export interface ExtractionProgress { processed: number; total: number; }

/**
 * One entry per sampled tick; null is a Missing_Frame (no pose detected).
 * `startSeconds` is the source time of frame 0 (0 without a range). The caller
 * passes it on as the trim offset for audio (Requirement 48.5).
 */
export interface RawClip { frames: (PoseFrame | null)[]; startSeconds?: number; }

/** Source-time window to extract, in seconds (Requirement 48.4). */
export interface ExtractRange { startSeconds: number; endSeconds: number; }

export type Delegate = 'GPU' | 'CPU';
/** Which delegate runs, and why the GPU was not used (Requirement 47.3). */
export interface DelegateInfo { delegate: Delegate; fallbackCause: string | null }

export interface LandmarkerOptions {
  /** Skip the GPU attempt (used for the retry after a first-frame GPU failure). */
  forceCpu?: boolean;
  /** Cause text to report with the CPU delegate when `forceCpu` follows a GPU failure. */
  fallbackCause?: string;
}

/** Landmarkers created here remember their delegate for the first-frame retry. */
const delegateOf = new WeakMap<PoseLandmarker, DelegateInfo>();

/** The delegate a landmarker from `createPoseLandmarker` runs on, if known. */
export function delegateInfoOf(landmarker: PoseLandmarker): DelegateInfo | undefined {
  return delegateOf.get(landmarker);
}

function causeText(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e);
}

/**
 * Creates a Pose_Landmarker in VIDEO running mode using the locally served
 * model and wasm files (Requirements 1.4, 3.2, 4.1). Requests the GPU delegate
 * first and falls back to the CPU delegate with the cause (Requirements 47.1,
 * 47.2). A CPU failure rejects with the MediaPipe error as before (Requirement 4.6).
 * `onDelegate` reports the delegate in use (Requirement 47.3).
 */
export async function createPoseLandmarker(
  onDelegate?: (info: DelegateInfo) => void,
  options: LandmarkerOptions = {},
): Promise<PoseLandmarker> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const make = (delegate: Delegate) => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
  });
  const done = (lm: PoseLandmarker, info: DelegateInfo): PoseLandmarker => {
    delegateOf.set(lm, info);
    onDelegate?.(info);
    return lm;
  };

  let cause: string | null = options.fallbackCause ?? null;
  if (!options.forceCpu) {
    try {
      return done(await make('GPU'), { delegate: 'GPU', fallbackCause: null });
    } catch (e) {
      cause = causeText(e);
    }
  }
  return done(await make('CPU'), { delegate: 'CPU', fallbackCause: cause });
}

/** Longest wait for one seek, including the wait for a decoded frame (ms). */
export const SEEK_TIMEOUT_MS = 8_000;
const FRAME_POLL_MS = 25;
/** HTMLMediaElement.HAVE_CURRENT_DATA, spelled out so a missing global cannot break the wait. */
const HAVE_CURRENT_DATA = 2;

/** Extraction failures the page turns into a plain message. */
export class ExtractionError extends Error {
  constructor(readonly kind: 'seek-timeout' | 'bad-duration', message: string) {
    super(message);
    this.name = 'ExtractionError';
  }
}

/**
 * Seeks and resolves once a frame for the new position is decoded. `seeked` alone is not
 * enough on iOS Safari. If a frame is already present (readyState >= HAVE_CURRENT_DATA) the
 * extra wait is skipped, so desktop timing is unchanged. Rejects after `timeoutMs`.
 */
function seekTo(video: HTMLVideoElement, time: number, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let poll: ReturnType<typeof setTimeout> | undefined;
    let done = false;
    const cleanup = () => {
      done = true;
      clearTimeout(timer);
      clearTimeout(poll);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    const finish = () => { if (!done) { cleanup(); resolve(); } };
    const onError = () => { cleanup(); reject(new Error('Video seek failed')); };
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked);
      if (video.readyState >= HAVE_CURRENT_DATA) { finish(); return; }
      if (typeof video.requestVideoFrameCallback === 'function') video.requestVideoFrameCallback(finish);
      const check = () => {
        if (done) return;
        if (video.readyState >= HAVE_CURRENT_DATA) finish();
        else poll = setTimeout(check, FRAME_POLL_MS);
      };
      check();
    };
    const timer = setTimeout(() => {
      if (done) return;
      cleanup();
      reject(new ExtractionError('seek-timeout', `Video seek timed out at ${time.toFixed(2)} s`));
    }, timeoutMs);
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
   *
   * With `range`, only seconds inside it are seeked and extracted: tick i seeks
   * to `range.startSeconds + i / SAMPLE_RATE`, and there are at most
   * floor((end - start) * SAMPLE_RATE) ticks (Requirement 48.4). MediaPipe
   * timestamps come from `i / SAMPLE_RATE`. The result carries `startSeconds`.
   */
  async extract(
    video: HTMLVideoElement,
    onProgress: (p: ExtractionProgress) => void,
    range?: ExtractRange,
    seekTimeoutMs: number = SEEK_TIMEOUT_MS,
  ): Promise<RawClip> {
    if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
      await new Promise<void>((resolve, reject) => {
        video.addEventListener('loadedmetadata', () => resolve(), { once: true });
        video.addEventListener('error', () => reject(new Error('Video failed to load')), { once: true });
      });
    }
    video.pause();

    if (!Number.isFinite(video.duration) || !(video.duration > 0)) {
      throw new ExtractionError('bad-duration', `The video reports no usable length (duration ${video.duration}).`);
    }

    const start = range ? Math.max(0, range.startSeconds) : 0;
    const end = range ? Math.min(range.endSeconds, video.duration) : video.duration;
    const total = Math.max(0, Math.floor((end - start) * SAMPLE_RATE));
    const frames: (PoseFrame | null)[] = [];
    onProgress({ processed: 0, total });

    for (let i = 0; i < total; i++) {
      const tick = i / SAMPLE_RATE;
      await seekTo(video, start + tick, seekTimeoutMs);

      const timestampMs = Math.max(this.lastTimestampMs + 1, Math.round(tick * 1000));
      this.lastTimestampMs = timestampMs;

      const result = this.landmarker.detectForVideo(video, timestampMs);
      const world = result.worldLandmarks[0];
      const image = result.landmarks[0];
      frames.push(world && image ? buildPoseFrame(world, image) : null);

      onProgress({ processed: i + 1, total });
      await yieldToEventLoop();
    }

    return { frames, startSeconds: start };
  }
}

export interface ExtractWithFallbackResult {
  raw: RawClip;
  /** The delegate that produced the result. */
  delegate: DelegateInfo;
}

/**
 * Extracts one clip and handles a GPU delegate that initialises but fails
 * before the first frame is done (Requirement 47.2): the failed landmarker is
 * closed, a CPU landmarker is created with the browser's error text as the
 * cause, and extraction restarts without user input. A failure after the first
 * frame, or any CPU failure, rejects. `onDelegate` fires at start and again on
 * fallback. The landmarker is closed before returning.
 */
export async function extractWithFallback(
  video: HTMLVideoElement,
  onProgress: (p: ExtractionProgress) => void,
  options: {
    range?: ExtractRange;
    onDelegate?: (info: DelegateInfo) => void;
    create?: typeof createPoseLandmarker;
  } = {},
): Promise<ExtractWithFallbackResult> {
  const create = options.create ?? createPoseLandmarker;
  let landmarker = await create(options.onDelegate);
  let info = delegateOf.get(landmarker) ?? { delegate: 'CPU' as Delegate, fallbackCause: null };
  let processed = 0;
  const track = (p: ExtractionProgress): void => { processed = p.processed; onProgress(p); };
  try {
    try {
      const raw = await new Pose_Extractor(landmarker).extract(video, track, options.range);
      return { raw, delegate: info };
    } catch (e) {
      if (info.delegate !== 'GPU' || processed > 0) throw e;
      landmarker.close();
      landmarker = await create(options.onDelegate, { forceCpu: true, fallbackCause: causeText(e) });
      info = delegateOf.get(landmarker) ?? { delegate: 'CPU', fallbackCause: causeText(e) };
      const raw = await new Pose_Extractor(landmarker).extract(video, track, options.range);
      return { raw, delegate: info };
    }
  } finally {
    landmarker.close();
  }
}
