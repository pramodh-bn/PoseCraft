// Recording format logic for Stage M4 (Requirements 34 and 35).
// Pure: no DOM access at import time, no network. Browser probes are injectable
// so the logic can run in Node. The recorder itself (task 5.4) is added below later.

export type Container = 'WebM' | 'MP4';

export interface RecordingFormat {
  container: Container;
  extension: 'webm' | 'mp4';
  /** The first supported candidate MIME type for this container. */
  mimeType: string;
}

/** Candidate MIME types per container, best first. */
export const CANDIDATES: Readonly<
  Record<Container, { extension: 'webm' | 'mp4'; mimeTypes: readonly string[] }>
> = {
  WebM: {
    extension: 'webm',
    mimeTypes: [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ],
  },
  MP4: {
    extension: 'mp4',
    mimeTypes: [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1,mp4a.40.2',
      'video/mp4;codecs=h264,aac',
      'video/mp4;codecs=avc1.42E01E,opus',
      'video/mp4;codecs=avc1,opus',
      'video/mp4;codecs=h264,opus',
      'video/mp4;codecs=avc1',
      'video/mp4',
    ],
  },
};

export const MP4_NOTE = 'MP4 is the better choice for uploading to TikTok or playing on an iPhone.';
export const NOT_SUPPORTED_MESSAGE = 'Recording is not supported in this browser.';
export const NO_FORMATS_MESSAGE =
  'Recording is not supported: this browser offers neither WebM nor MP4.';

type IsTypeSupported = (mimeType: string) => boolean;

function defaultIsTypeSupported(mimeType: string): boolean {
  const mr = (globalThis as { MediaRecorder?: { isTypeSupported?: IsTypeSupported } }).MediaRecorder;
  return typeof mr?.isTypeSupported === 'function' ? mr.isTypeSupported(mimeType) : false;
}

/** 34.2: WebM first when present, then MP4. An empty array means nothing can be recorded (35.2). */
export function supportedRecordingFormats(
  isTypeSupported: IsTypeSupported = defaultIsTypeSupported,
): RecordingFormat[] {
  const formats: RecordingFormat[] = [];
  for (const container of ['WebM', 'MP4'] as const) {
    const { extension, mimeTypes } = CANDIDATES[container];
    const mimeType = mimeTypes.find((t) => {
      try {
        return isTypeSupported(t) === true;
      } catch {
        return false;
      }
    });
    if (mimeType !== undefined) formats.push({ container, extension, mimeType });
  }
  return formats;
}

export interface FormatChoice {
  formats: RecordingFormat[];
  /** True only when both WebM and MP4 are supported (34.4). */
  showPicker: boolean;
  /** WebM when available unless the user picked MP4; the only format otherwise; null when none. */
  selected: RecordingFormat | null;
  /** The MP4 note of 34.5, only when the picker is shown. */
  note: string | null;
  /** The single-format line of 34.6, only when exactly one format is supported. */
  singleFormatLine: string | null;
}

export function formatChoice(formats: RecordingFormat[], userPick?: Container): FormatChoice {
  const webm = formats.find((f) => f.container === 'WebM');
  const mp4 = formats.find((f) => f.container === 'MP4');
  const showPicker = webm !== undefined && mp4 !== undefined;
  let selected: RecordingFormat | null;
  if (showPicker) selected = userPick === 'MP4' ? mp4! : webm!;
  else selected = webm ?? mp4 ?? null;
  return {
    formats,
    showPicker,
    selected,
    note: showPicker ? MP4_NOTE : null,
    singleFormatLine:
      !showPicker && selected
        ? `Recording format: ${selected.container} (the only format this browser can record)`
        : null,
  };
}

export type RecordingSupport =
  | { supported: true; formats: RecordingFormat[] }
  | { supported: false; message: string };

function defaultHasMediaRecorder(): boolean {
  return typeof (globalThis as { MediaRecorder?: unknown }).MediaRecorder !== 'undefined';
}

function defaultHasCaptureStream(): boolean {
  const canvas = (globalThis as { HTMLCanvasElement?: { prototype?: { captureStream?: unknown } } })
    .HTMLCanvasElement;
  return typeof canvas?.prototype?.captureStream === 'function';
}

/**
 * 35.1 and 35.2: decide whether the record control is shown. When recording is supported it also
 * warms up the video encoder for the default format (see warmUpVideoEncoder).
 */
export function recordingSupportStatus(
  hasMediaRecorder: boolean = defaultHasMediaRecorder(),
  hasCaptureStream: boolean = defaultHasCaptureStream(),
  getFormats: () => RecordingFormat[] = () => supportedRecordingFormats(),
  warmUp: (mimeType: string) => void = (t) => warmUpVideoEncoder(t),
): RecordingSupport {
  if (!hasMediaRecorder || !hasCaptureStream) {
    return { supported: false, message: NOT_SUPPORTED_MESSAGE };
  }
  const formats = getFormats();
  if (formats.length === 0) return { supported: false, message: NO_FORMATS_MESSAGE };
  const first = formatChoice(formats).selected;
  if (first) {
    try {
      warmUp(first.mimeType);
    } catch {
      /* a failed warm-up only means the first recording may start late */
    }
  }
  return { supported: true, formats };
}

/** How long the warm-up recording waits for the browser's 'start' before it gives up. */
export const WARM_UP_MAX_MS = 15_000;
const WARM_UP_SIZE = 128;

interface WarmUpCanvas {
  width: number;
  height: number;
  getContext(kind: '2d'): { fillStyle: string; fillRect(x: number, y: number, w: number, h: number): void } | null;
  captureStream(fps: number): { getTracks(): { stop(): void }[] };
}

export interface WarmUpEnv {
  createCanvas: () => WarmUpCanvas;
  createMediaRecorder: (stream: unknown, mimeType: string) => {
    onstart: (() => void) | null;
    onerror: ((e: unknown) => void) | null;
    state: string;
    start(): void;
    stop(): void;
  };
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
  setInterval: (fn: () => void, ms: number) => unknown;
  clearInterval: (id: unknown) => void;
}

function browserWarmUpEnv(): WarmUpEnv | null {
  const g = globalThis as unknown as {
    document?: { createElement(t: 'canvas'): WarmUpCanvas };
    MediaRecorder?: new (s: unknown, o: { mimeType: string }) => ReturnType<WarmUpEnv['createMediaRecorder']>;
  };
  if (!g.document || typeof g.MediaRecorder !== 'function') return null;
  const Rec = g.MediaRecorder;
  return {
    createCanvas: () => g.document!.createElement('canvas'),
    createMediaRecorder: (s, t) => new Rec(s, { mimeType: t }),
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (id) => clearInterval(id as ReturnType<typeof setInterval>),
  };
}

let warmedUp = false;

/**
 * Records a blank, offscreen 128 x 128 canvas without sound until the browser fires 'start', then
 * throws the recording away. Edge sets up its video encoder on the first recording of a browser
 * session, which delayed 'start' by 2.2 to 2.6 s (later ones: about 0.2 s), so doing it once at
 * load keeps that delay away from the user's first recording. Nothing is kept or sent anywhere.
 * Runs once per page; returns false when it did not run.
 */
export function warmUpVideoEncoder(mimeType: string, env: WarmUpEnv | null = browserWarmUpEnv()): boolean {
  if (warmedUp || !env) return false;
  warmedUp = true;
  let rec: ReturnType<WarmUpEnv['createMediaRecorder']> | null = null;
  let tracks: { stop(): void }[] = [];
  let painter: unknown = null;
  let giveUp: unknown = null;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    if (painter !== null) env.clearInterval(painter);
    if (giveUp !== null) env.clearTimeout(giveUp);
    try {
      if (rec && rec.state !== 'inactive') rec.stop();
    } catch {
      /* ignore */
    }
    for (const t of tracks) {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    }
  };
  try {
    const canvas = env.createCanvas();
    canvas.width = WARM_UP_SIZE;
    canvas.height = WARM_UP_SIZE;
    const ctx = canvas.getContext('2d');
    let n = 0;
    const paint = () => {
      if (!ctx) return;
      ctx.fillStyle = n++ % 2 === 0 ? '#000' : '#111';
      ctx.fillRect(0, 0, WARM_UP_SIZE, WARM_UP_SIZE);
    };
    paint();
    const stream = canvas.captureStream(30);
    tracks = stream.getTracks();
    rec = env.createMediaRecorder(stream, mimeType);
    rec.onstart = finish;
    rec.onerror = finish;
    painter = env.setInterval(paint, 33);
    giveUp = env.setTimeout(finish, WARM_UP_MAX_MS);
    rec.start();
  } catch {
    finish();
  }
  return true;
}

/** Test hook: lets warmUpVideoEncoder run again. */
export function resetWarmUpForTests(): void {
  warmedUp = false;
}

/**
 * Reads the produced container from a Blob `type` or a recorder `mimeType`
 * (for example "video/webm;codecs=vp9,opus"). Returns null when it is neither WebM nor MP4.
 */
export function containerFromMimeType(mimeType: string | null | undefined): Container | null {
  if (!mimeType) return null;
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base === 'video/webm' || base === 'audio/webm') return 'WebM';
  if (base === 'video/mp4' || base === 'audio/mp4') return 'MP4';
  return null;
}

export function extensionFor(container: Container): 'webm' | 'mp4' {
  return CANDIDATES[container].extension;
}

/** 34.3: file name with the extension that matches the container. */
export function buildFileName(container: Container, baseName = 'mashup'): string {
  return `${baseName}.${extensionFor(container)}`;
}

export interface ProducedFormatReport {
  /** Container the recorder produced; null if the reported mimeType was not WebM or MP4. */
  produced: Container | null;
  /** Container the user chose (or the single format used). */
  chosen: Container;
  /** Extension for the download: the produced one, or the chosen one when production is unknown. */
  extension: 'webm' | 'mp4';
  fileName: string;
  /** True when produced is known and differs from chosen (34.7). */
  mismatch: boolean;
  /** Text for the report (34.1, 34.7). */
  message: string;
}

/** 34.1, 34.3, 34.7: describe what the recorder actually produced. */
export function describeProducedFormat(
  chosen: Container,
  mimeType: string | null | undefined,
  baseName = 'mashup',
): ProducedFormatReport {
  const produced = containerFromMimeType(mimeType);
  if (produced === null) {
    const extension = extensionFor(chosen);
    return {
      produced: null,
      chosen,
      extension,
      fileName: `${baseName}.${extension}`,
      mismatch: false,
      message: `The browser did not report the recorded format. The file is named as ${chosen}.`,
    };
  }
  const mismatch = produced !== chosen;
  return {
    produced,
    chosen,
    extension: extensionFor(produced),
    fileName: buildFileName(produced, baseName),
    mismatch,
    message: mismatch
      ? `You chose ${chosen}; the browser produced ${produced}.`
      : `Recorded as ${produced}`,
  };
}

// ---------------------------------------------------------------------------
// Recorder (task 5.4, Requirements 33, 36 and 5.4).
//
// Records the blend view canvas (the design names it; no composite canvas) together with the
// audio tapped into a MediaStreamAudioDestinationNode. Everything stays in the browser: no
// network call is made and the Blob is only turned into an object URL.
// Browser objects are injected so the logic runs in Node.
// ---------------------------------------------------------------------------

import { CAPTURE_RATES, canvasCaptureProbe, chooseCaptureRate } from './captureRate';

/** Former fixed capture rate. The recorder now picks the highest accepted rate of CAPTURE_RATES (49.11). */
export const CAPTURE_FPS = 30;
/** Max_Recording_Length (Requirement 33.3). */
export const MAX_RECORDING_MS = 20_000;
/** Allowed gap between file duration and recorded length (36.2). */
export const DURATION_TOLERANCE_S = 0.5;
const PROGRESS_INTERVAL_MS = 100;
/** If a MediaRecorder never fires 'start', the recording counts as started after this long. */
export const START_WAIT_MS = 15_000;

export type CheckName = 'video loads' | 'duration' | 'audio decodes';
export type CheckStatus = 'passed' | 'failed' | 'not-run';

export interface CheckOutcome {
  name: CheckName;
  status: CheckStatus;
  detail: string;
}

export interface VerificationReport {
  checks: CheckOutcome[];
  /** passed: all three passed. failed: at least one failed. not-run: none failed, at least one could not run. */
  overall: 'passed' | 'failed' | 'not-run';
  /** Text to show the user (36.3). */
  message: string;
}

export interface VideoProbe {
  videoWidth: number;
  /** Seconds. May be Infinity or NaN when the browser cannot tell. */
  duration: number;
}

export interface DecodedAudioProbe {
  length: number;
  duration: number;
}

export interface VerifyDeps {
  /** Loads the object URL in a video element; rejects when the element cannot load the file. */
  loadVideo: (url: string) => Promise<VideoProbe>;
  /** Decodes the bytes with the Web Audio API; null when the browser has no such API. */
  decodeAudio: ((bytes: ArrayBuffer) => Promise<DecodedAudioProbe>) | null;
  createObjectURL: (blob: Blob) => string;
  revokeObjectURL: (url: string) => void;
  /** Smallest size in bytes a playable recording can have. A smaller blob is a header-only file and fails. */
  minBytes?: number;
}

/** Smallest plausible playable recording. Edge's header-only WebM is about 1 KB. */
export const MIN_PLAYABLE_BYTES = 2048;
/** How long the browser gets to open the recording before it counts as unplayable. */
export const VERIFY_LOAD_TIMEOUT_MS = 10_000;

/** Thrown by loadVideo when the browser has no way to open a video at all, so nothing was checked. */
export class VerifyUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VerifyUnavailableError';
  }
}

function errText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === 'string' && e) return e;
  if (e && typeof e === 'object') {
    const m = (e as { message?: unknown }).message;
    if (typeof m === 'string' && m) return m;
  }
  return 'unknown cause';
}

/**
 * 36.3: the three browser-observable checks. A check that cannot run is reported as 'not-run',
 * never as a missing track.
 */
export async function verifyRecording(
  blob: Blob,
  expectedSeconds: number,
  deps: VerifyDeps,
): Promise<VerificationReport> {
  const checks: CheckOutcome[] = [];
  let videoLoaded = false;
  let probe: VideoProbe | null = null;
  let url: string | null = null;

  const tooSmall = deps.minBytes !== undefined && blob.size < deps.minBytes;
  try {
    if (tooSmall) throw new Error(`the file is only ${blob.size} bytes, which is a header with no video in it`);
    url = deps.createObjectURL(blob);
    probe = await deps.loadVideo(url);
    videoLoaded = true;
  } catch (e) {
    probe = null;
    if (e instanceof VerifyUnavailableError) {
      checks.push({
        name: 'video loads',
        status: 'not-run',
        detail: `This browser could not open the recorded file to check it (${errText(e)}).`,
      });
      checks.push({
        name: 'duration',
        status: 'not-run',
        detail: 'The duration could not be read because the file did not open.',
      });
    } else {
      // The browser tried and the file would not open: the recording is unplayable.
      checks.push({
        name: 'video loads',
        status: 'failed',
        detail: `The recording will not open (${errText(e)}).`,
      });
      checks.push({
        name: 'duration',
        status: 'failed',
        detail: 'The duration could not be read because the file did not open.',
      });
    }
  } finally {
    if (url !== null) {
      try {
        deps.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
  }

  if (videoLoaded && probe) {
    checks.push(
      probe.videoWidth > 0
        ? { name: 'video loads', status: 'passed', detail: `Video is ${probe.videoWidth} pixels wide.` }
        : { name: 'video loads', status: 'failed', detail: 'The file loaded but has no video picture (videoWidth is 0).' },
    );
    if (!Number.isFinite(probe.duration) || probe.duration <= 0) {
      checks.push({
        name: 'duration',
        status: 'failed',
        detail: 'The file has no usable duration, so it will not play.',
      });
    } else {
      const diff = Math.abs(probe.duration - expectedSeconds);
      checks.push(
        diff <= DURATION_TOLERANCE_S
          ? { name: 'duration', status: 'passed', detail: `Duration ${probe.duration.toFixed(2)} s.` }
          : {
              name: 'duration',
              status: 'failed',
              detail: `Duration is ${probe.duration.toFixed(2)} s but ${expectedSeconds.toFixed(2)} s was recorded.`,
            },
      );
    }
  }

  // Audio decode. Only meaningful as a failure when the container itself opened.
  if (deps.decodeAudio === null) {
    checks.push({
      name: 'audio decodes',
      status: 'not-run',
      detail: 'This browser has no audio decoder to check the sound track.',
    });
  } else if (!videoLoaded) {
    checks.push({
      name: 'audio decodes',
      status: 'not-run',
      detail: 'The audio could not be checked because the file did not open.',
    });
  } else {
    try {
      const decoded = await deps.decodeAudio(await readBytes(blob));
      checks.push(
        decoded.length > 0
          ? { name: 'audio decodes', status: 'passed', detail: `Audio is ${decoded.duration.toFixed(2)} s.` }
          : { name: 'audio decodes', status: 'failed', detail: 'The audio decoded to an empty buffer.' },
      );
    } catch (e) {
      checks.push({
        name: 'audio decodes',
        status: 'failed',
        detail: `The audio could not be decoded (${errText(e)}).`,
      });
    }
  }

  const failed = checks.filter((c) => c.status === 'failed');
  const notRun = checks.filter((c) => c.status === 'not-run');
  const unopened = failed.find((c) => c.name === 'video loads');
  if (unopened) {
    return {
      checks,
      overall: 'failed',
      message: `Recording failed: the file could not be played back (video loads: ${unopened.detail})`,
    };
  }
  if (failed.length > 0) {
    return {
      checks,
      overall: 'failed',
      message: `Recording check failed: ${failed.map((c) => `${c.name} (${c.detail})`).join('; ')}`,
    };
  }
  if (notRun.length > 0) {
    return {
      checks,
      overall: 'not-run',
      message: `The recording check could not run for: ${notRun.map((c) => c.name).join(', ')}. The file was not found to be faulty.`,
    };
  }
  return { checks, overall: 'passed', message: 'Recording check passed: the file has video and audio.' };
}

async function readBytes(blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer();
}

/** Real browser checks. Only call in a browser. */
export function browserVerifyDeps(): VerifyDeps {
  const g = globalThis as unknown as {
    document?: Document;
    OfflineAudioContext?: new (c: number, l: number, r: number) => OfflineAudioContext;
    webkitOfflineAudioContext?: new (c: number, l: number, r: number) => OfflineAudioContext;
  };
  const Offline = g.OfflineAudioContext ?? g.webkitOfflineAudioContext;
  return {
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
    minBytes: MIN_PLAYABLE_BYTES,
    decodeAudio: Offline
      ? async (bytes) => {
          const buf = await new Offline(1, 1, 44100).decodeAudioData(bytes);
          return { length: buf.length, duration: buf.duration };
        }
      : null,
    loadVideo: (url) =>
      new Promise<VideoProbe>((resolve, reject) => {
        if (!g.document) {
          reject(new VerifyUnavailableError('no document'));
          return;
        }
        const video = g.document.createElement('video'); // never added to the page
        video.muted = true;
        video.preload = 'metadata';
        let settled = false;
        const done = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          video.onerror = null;
          video.onloadedmetadata = null;
          video.ondurationchange = null;
          video.ontimeupdate = null;
          video.onseeked = null;
          video.removeAttribute('src');
          video.load();
          fn();
        };
        const timer = setTimeout(
          () => done(() => reject(new Error('the browser did not finish opening it in time'))),
          VERIFY_LOAD_TIMEOUT_MS,
        );
        const finish = () => {
          const probe = { videoWidth: video.videoWidth, duration: video.duration };
          done(() => resolve(probe));
        };
        video.onerror = () => {
          done(() => reject(new Error(video.error?.message || 'the video element reported an error')));
        };
        video.onloadedmetadata = () => {
          if (video.duration !== Infinity) {
            finish();
            return;
          }
          // MediaRecorder files often lack a duration. Seeking far past the end makes the browser
          // find the real one. Decide only once it is finite, or the seek finished without one.
          video.ondurationchange = () => {
            if (Number.isFinite(video.duration)) finish();
          };
          video.ontimeupdate = () => finish();
          video.onseeked = () => finish();
          video.currentTime = 1e101;
        };
        video.src = url;
      }),
  };
}

export interface RecordingResult {
  blob: Blob;
  /** Format the recorder reported (or the requested one when none was reported). */
  mimeType: string;
  /** Seconds that were recorded (capped, or shorter if the user stopped). */
  recordedSeconds: number;
  /** Which end caused the stop. */
  endedBy: 'timeline-end' | 'max-length' | 'user-stop';
  format: ProducedFormatReport;
  verification: VerificationReport;
  /** Object URL for the download link; null when a check failed (design: link withheld). */
  objectUrl: string | null;
  fileName: string;
}

export interface RecorderHandle {
  /** Begins recording, then restarts the timeline at the window start (0 without a window) via options.restartPlayback. */
  start(): void;
  /** Stops and keeps what was recorded so far. */
  stop(): void;
  /** Stops and discards the recording (33.7). */
  cancel(): void;
  onProgress(cb: (elapsedMs: number, maxMs: number) => void): void;
  onComplete(cb: (result: RecordingResult) => void): void;
  /** Every failure arrives here as a message ready to display. */
  onError(cb: (message: string) => void): void;
}

interface MediaRecorderLike {
  state: string;
  mimeType: string;
  ondataavailable: ((e: { data: Blob }) => void) | null;
  onstop: (() => void) | null;
  onerror: ((e: unknown) => void) | null;
  /** Fired when the browser really starts recording. Optional so plain test doubles still work. */
  onstart?: (() => void) | null;
  start(timeslice?: number): void;
  stop(): void;
}

export interface RecorderOptions {
  /** Length of the Output_Timeline in seconds. */
  outputLengthSeconds: number;
  /** The container the user chose or the only one available; used for the 34.7 report. */
  chosen?: Container;
  /** Rewinds the Output_Timeline to the window start (0 without a window) and plays it. Playback is not torn down by the recorder. */
  restartPlayback?: (startSeconds: number) => void;
  /** The Record_Window (45, 46). Without it the whole Output_Timeline from 0 is recorded. */
  window?: { startSeconds: number; endSeconds: number };
  /** Capture rate for captureStream. Without it the highest rate the canvas accepts of 60, 30, 25, 20, 15 is used (49.11, 49.12). */
  captureFps?: number;
  /** Clock in ms; the page may pass audioContext.currentTime * 1000. */
  now?: () => number;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (id: unknown) => void;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (id: unknown) => void;
  createMediaRecorder?: (stream: MediaStream, mimeType: string) => MediaRecorderLike;
  createStream?: (tracks: MediaStreamTrack[]) => MediaStream;
  verifyDeps?: VerifyDeps;
}

export function createRecorder(
  canvas: HTMLCanvasElement,
  audioDestination: MediaStreamAudioDestinationNode,
  mimeType: string,
  options: RecorderOptions,
): RecorderHandle {
  const now = options.now ?? (() => performance.now());
  const setT = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const clearT = options.clearTimeout ?? ((id) => clearTimeout(id as ReturnType<typeof setTimeout>));
  const setI = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clearI = options.clearInterval ?? ((id) => clearInterval(id as ReturnType<typeof setInterval>));
  const makeRecorder =
    options.createMediaRecorder ??
    ((stream, type) =>
      new (globalThis as unknown as { MediaRecorder: new (s: MediaStream, o: { mimeType: string }) => MediaRecorderLike })
        .MediaRecorder(stream, { mimeType: type }));
  const makeStream =
    options.createStream ??
    ((tracks) => new (globalThis as unknown as { MediaStream: new (t: MediaStreamTrack[]) => MediaStream }).MediaStream(tracks));

  let progressCb: ((elapsedMs: number, maxMs: number) => void) | null = null;
  let completeCb: ((r: RecordingResult) => void) | null = null;
  let errorCb: ((m: string) => void) | null = null;

  const windowStart = options.window?.startSeconds ?? 0;
  const lengthMs = options.window
    ? (options.window.endSeconds - options.window.startSeconds) * 1000
    : options.outputLengthSeconds * 1000;
  const maxMs = Math.min(lengthMs, MAX_RECORDING_MS);

  let recorder: MediaRecorderLike | null = null;
  let videoTracks: MediaStreamTrack[] = [];
  let chunks: Blob[] = [];
  let startedAt = 0;
  let stopAt = 0;
  let timer: unknown = null;
  let ticker: unknown = null;
  let startTimeout: unknown = null;
  /** True once the browser really records (its 'start' event, or at once for a recorder without one). */
  let begun = false;
  /** A kept stop arrived before 'start' and waits for it. */
  let stopPending = false;
  /** The stop waited for 'start', so the file runs past the stop request. */
  let stopDeferred = false;
  let active = false;
  let discard = false;
  let failed = false;
  let endedBy: RecordingResult['endedBy'] = 'timeline-end';

  const fail = (message: string) => {
    failed = true;
    cleanup();
    errorCb?.(message);
  };

  function cleanup() {
    active = false;
    if (timer !== null) clearT(timer);
    if (ticker !== null) clearI(ticker);
    if (startTimeout !== null) clearT(startTimeout);
    timer = null;
    ticker = null;
    startTimeout = null;
    for (const t of videoTracks) {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    }
    videoTracks = [];
  }

  function requestStop(reason: RecordingResult['endedBy'], throwAway: boolean) {
    if (!active || !recorder) return;
    endedBy = reason;
    discard = throwAway;
    if (timer !== null) clearT(timer);
    if (ticker !== null) clearI(ticker);
    timer = null;
    ticker = null;
    // Stopping before the browser's 'start' event throws away the frames it is still holding, which
    // leaves a header-only file. A kept recording therefore stops once the browser has started.
    if (!begun && !throwAway) {
      stopPending = true;
      return;
    }
    stopRecorderNow();
  }

  function stopRecorderNow() {
    if (!active || !recorder) return;
    stopPending = false;
    if (startTimeout !== null) clearT(startTimeout);
    startTimeout = null;
    stopAt = now();
    try {
      if (recorder.state !== 'inactive') recorder.stop();
      else recorder.onstop?.();
    } catch (e) {
      fail(`Recording failed: ${errText(e)}`);
    }
  }

  async function finish() {
    const wasDiscarded = discard;
    const elapsed = Math.max(0, Math.min(stopAt - startedAt, MAX_RECORDING_MS));
    const reportedType = recorder?.mimeType || mimeType;
    cleanup();
    if (wasDiscarded || failed) {
      chunks = [];
      return;
    }
    const blob = new Blob(chunks, { type: reportedType });
    chunks = [];
    if (blob.size === 0) {
      errorCb?.('Recording failed: the browser produced an empty file.');
      return;
    }
    // Timeline end and cap stops are timer driven, so use the planned length rather than timer jitter.
    // A stop that waited for 'start' (see requestStop) ends later than planned, so use the real length then too.
    const recordedSeconds = (endedBy === 'user-stop' || stopDeferred ? elapsed : maxMs) / 1000;
    const format = describeProducedFormat(
      options.chosen ?? containerFromMimeType(mimeType) ?? 'WebM',
      reportedType || blob.type,
    );
    let deps: VerifyDeps;
    try {
      deps = options.verifyDeps ?? browserVerifyDeps();
    } catch (e) {
      deps = null as unknown as VerifyDeps;
      void e;
    }
    let verification: VerificationReport;
    if (!deps) {
      verification = {
        checks: [],
        overall: 'not-run',
        message: 'The recording check could not run in this browser. The file was not found to be faulty.',
      };
    } else {
      try {
        verification = await verifyRecording(blob, recordedSeconds, deps);
      } catch (e) {
        verification = {
          checks: [],
          overall: 'not-run',
          message: `The recording check could not run (${errText(e)}). The file was not found to be faulty.`,
        };
      }
    }
    let objectUrl: string | null = null;
    // Only a recording that was verified to open is offered for download.
    const opens = verification.checks.some((c) => c.name === 'video loads' && c.status === 'passed');
    if (verification.overall !== 'failed' && opens) {
      try {
        objectUrl = (deps ?? browserVerifyDeps()).createObjectURL(blob);
      } catch (e) {
        errorCb?.(`Recording failed: could not prepare the download (${errText(e)}).`);
        return;
      }
    }
    completeCb?.({
      blob,
      mimeType: reportedType,
      recordedSeconds,
      endedBy,
      format,
      verification,
      objectUrl,
      fileName: format.fileName,
    });
  }

  return {
    onProgress(cb) {
      progressCb = cb;
    },
    onComplete(cb) {
      completeCb = cb;
    },
    onError(cb) {
      errorCb = cb;
    },
    start() {
      if (active) return;
      if (!Number.isFinite(lengthMs) || lengthMs <= 0) {
        errorCb?.('Recording failed: the output timeline has no length to record.');
        return;
      }
      failed = false;
      discard = false;
      chunks = [];
      try {
        const cs = canvas as unknown as { captureStream(fps: number): MediaStream };
        const fps = options.captureFps ?? chooseCaptureRate(canvasCaptureProbe(cs), CAPTURE_RATES);
        if (fps === null) throw new Error('the canvas accepts none of the capture rates 60, 30, 25, 20 and 15 frames per second');
        const videoStream = cs.captureStream(fps);
        videoTracks = videoStream.getVideoTracks();
        const audioTracks = audioDestination.stream.getAudioTracks();
        if (videoTracks.length === 0) throw new Error('the canvas gave no video track');
        if (audioTracks.length === 0) throw new Error('the audio output gave no audio track');
        const rec = makeRecorder(makeStream([...videoTracks, ...audioTracks]), mimeType);
        recorder = rec;
        rec.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) chunks.push(e.data);
        };
        rec.onerror = (e) => {
          const inner = (e as { error?: unknown } | null)?.error ?? e;
          fail(`Recording failed: ${errText(inner)}`);
          try {
            if (rec.state !== 'inactive') rec.stop();
          } catch {
            /* ignore */
          }
        };
        rec.onstop = () => {
          void finish();
        };
        // The browser may fire 'start' well after start() returns: the first recording in a fresh
        // Edge did so 2.2 to 2.6 s late (over 4 s in the headless test) while it set up its video
        // encoder. It keeps the frames meanwhile and writes them once started, but a stop before
        // 'start' discards them, so stops wait for it (see requestStop).
        const hasStartEvent = 'onstart' in rec;
        begun = !hasStartEvent;
        stopPending = false;
        stopDeferred = false;
        if (hasStartEvent) {
          rec.onstart = () => onRecorderStarted();
          startTimeout = setT(() => onRecorderStarted(), START_WAIT_MS);
        }
        active = true;
        startedAt = now();
        rec.start();
        // Playback is only restarted after the recorder runs, so frame 0 is in the file.
        options.restartPlayback?.(windowStart);
      } catch (e) {
        fail(`Recording failed: ${errText(e)}`);
        return;
      }
      ticker = setI(() => {
        if (!active) return;
        progressCb?.(begun ? Math.max(0, Math.min(now() - startedAt, maxMs)) : 0, maxMs);
      }, PROGRESS_INTERVAL_MS);
      if (begun) armStopTimer();
      progressCb?.(0, maxMs);
    },
    stop() {
      requestStop('user-stop', false);
    },
    cancel() {
      requestStop('user-stop', true);
    },
  };

  function armStopTimer() {
    if (!active || timer !== null) return;
    timer = setT(() => requestStop(lengthMs > MAX_RECORDING_MS ? 'max-length' : 'timeline-end', false), maxMs);
  }

  function onRecorderStarted() {
    if (begun || !active) return;
    begun = true;
    // The file starts at the browser's 'start' event, so length, progress and the cap count from here.
    startedAt = now();
    if (startTimeout !== null) clearT(startTimeout);
    startTimeout = null;
    if (!stopPending) armStopTimer();
    if (stopPending) {
      stopDeferred = true;
      stopRecorderNow();
    }
  }
}
