// Record windows (Requirements 45 and 46). Pure: no DOM, no network.
// Times are seconds on the Output_Timeline.

/** Max_Recording_Length in seconds (Requirement 33.3). */
export const MAX_RECORDING_SECONDS = 20;
/** Minimum_Recording_Length in seconds (Requirement 46.4). */
export const MIN_RECORDING_SECONDS = 1;

export interface RecordWindow {
  startSeconds: number;
  endSeconds: number;
  /** Seconds of the window before the Transition_Start (>= 0). */
  beforeCutSeconds: number;
  /** Seconds of the window after the Transition_Window end (>= 0). */
  afterTransitionSeconds: number;
}

function clean(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

function build(start: number, end: number, transitionStart: number, transitionEnd: number): RecordWindow {
  return {
    startSeconds: start,
    endSeconds: end,
    beforeCutSeconds: Math.max(0, Math.min(end, transitionStart) - start),
    afterTransitionSeconds: Math.max(0, end - Math.max(start, transitionEnd)),
  };
}

/** 45.1, 45.2, 45.7, 45.8: the window of the record control, centred on the Transition_Start. */
export function centredRecordWindow(
  outputSeconds: number,
  transitionStartSeconds: number,
  transitionEndSeconds: number,
  maxSeconds: number = MAX_RECORDING_SECONDS,
): RecordWindow {
  const out = Math.max(0, clean(outputSeconds));
  const ts = clean(transitionStartSeconds);
  const te = clean(transitionEndSeconds);
  if (out <= maxSeconds) return build(0, out, ts, te);
  const start = Math.max(0, ts - maxSeconds / 2);
  const end = Math.min(start + maxSeconds, out);
  return build(start, end, ts, te);
}

/** 46.2, 46.4: the window of Record_From_Here, from the playback position. */
export function fromHereRecordWindow(
  outputSeconds: number,
  positionSeconds: number,
  maxSeconds: number = MAX_RECORDING_SECONDS,
  minSeconds: number = MIN_RECORDING_SECONDS,
  transitionStartSeconds = Infinity,
  transitionEndSeconds = Infinity,
): { window: RecordWindow; tooShort: boolean } {
  const out = Math.max(0, clean(outputSeconds));
  const start = Math.min(Math.max(0, clean(positionSeconds)), out);
  const end = Math.min(start + maxSeconds, out);
  return {
    window: build(start, end, transitionStartSeconds, transitionEndSeconds),
    tooShort: end - start < minSeconds,
  };
}

/**
 * A CSS gradient layer for the scrub bar: a band along the bottom of the track that covers the
 * window. The rest of the layer is transparent so it can sit next to the transition gradient.
 */
export function recordWindowGradient(
  w: RecordWindow,
  outputSeconds: number,
  markColor = 'rgba(230, 120, 30, 0.9)',
): string {
  if (!(outputSeconds > 0)) return 'none';
  const f = (s: number) => (Math.min(1, Math.max(0, s / outputSeconds)) * 100).toFixed(3);
  const a = f(w.startSeconds);
  const b = f(w.endSeconds);
  const band = '4px';
  return `linear-gradient(to right, transparent 0%, transparent ${a}%, ${markColor} ${a}%, ${markColor} ${b}%, transparent ${b}%, transparent 100%) bottom / 100% ${band} no-repeat`;
}
