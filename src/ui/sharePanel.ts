// Share panel (stage M4, Requirements 33 to 36, 5.1, 5.4). It owns the record controls: the
// format picker, Record, Stop, Cancel, the progress text, the produced-format report, the check
// result and the Download link. The page supplies the blend canvas, the audio tap and playback.
//
// Privacy: the clip is built in memory by MediaRecorder and offered as an object URL. Nothing here
// uses the network, and old object URLs are revoked.
//
// Node safety: under test/fakeDom.ts there is no MediaRecorder, so the panel shows the "not
// supported" message and never touches a browser recording API.
import {
  createRecorder,
  formatChoice,
  recordingSupportStatus,
  MAX_RECORDING_MS,
  type Container,
  type RecorderHandle,
  type RecorderOptions,
  type RecordingResult,
  type RecordingSupport,
} from '../share/recorder';
import { CAPTURE_RATES, canvasCaptureProbe, chooseCaptureRate } from '../share/captureRate';
import {
  centredRecordWindow,
  fromHereRecordWindow,
  MAX_RECORDING_SECONDS,
  MIN_RECORDING_SECONDS,
  type RecordWindow,
} from '../share/recordWindow';

/** The audio side of a recording: a node fed by the audio panel's master gain. */
export interface AudioTap {
  destination: MediaStreamAudioDestinationNode;
  /** Disconnects the node from the master gain. */
  release(): void;
}

export interface SharePanelHost {
  canvas: HTMLCanvasElement;
  /** Length of the Output_Timeline in seconds; 0 when there is nothing to record. */
  outputLengthSeconds(): number;
  /** A reason why recording cannot start now (page state, then audio state), or null. */
  blocker(): string | null;
  /** Called inside the Record click so the AudioContext is created in the user gesture. */
  openAudioTap(): AudioTap | { error: string };
  /** Audio clock in milliseconds, for the progress text. */
  audioClockMs(): number;
  /** Seeks the Output_Timeline to `startSeconds` (the window start) and plays it with sound. */
  restartPlayback(startSeconds: number): void;
  /** Transition_Start in seconds on the Output_Timeline. Default 0. */
  transitionStartSeconds?(): number;
  /** End of the Transition_Window in seconds. Default: the Transition_Start. */
  transitionEndSeconds?(): number;
  /** Current playback position in seconds, for Record from here. Default 0. */
  positionSeconds?(): number;
  /** The window that Record would capture changed (null: nothing to record). The page paints it on the scrub bar. */
  onWindowChange?(w: RecordWindow | null): void;
  /** Disables (true) or re-enables (false) the controls that change the cut, and playback controls. */
  lockControls(locked: boolean): void;
}

export interface SharePanelDeps {
  support?: RecordingSupport;
  createRecorder?: (
    canvas: HTMLCanvasElement,
    destination: MediaStreamAudioDestinationNode,
    mimeType: string,
    options: RecorderOptions,
  ) => RecorderHandle;
  revokeObjectURL?: (url: string) => void;
  /** Where SHARE_OPTIONS_MARKUP is mounted when it is not inside the root element (the collapsed More options section). */
  optionsRoot?: HTMLElement;
}

export interface SharePanel {
  /** The pair, the tempo, the audio source or the cut changed: update the Record button and its note. */
  refresh(): void;
  /** A new pair was loaded or the page was cleared: cancel any recording and drop the old clip. */
  reset(): void;
  isRecording(): boolean;
}

/** The default flow: one primary action under the views, with its progress, result and Download link. */
export const SHARE_PRIMARY_MARKUP = `
<section class="record-box" id="share-panel" aria-labelledby="share-heading">
  <div class="eyebrow">03 <span>/</span> Export</div>
  <h2 id="share-heading">Record and download</h2>
  <p class="hint">One click records the blend with its sound (up to 20 seconds, centred on the cut). Then download the video.</p>
  <div id="share-support-message" class="clamp" role="status"></div>
  <div id="share-controls">
    <div class="share-buttons">
      <button id="btn-record" type="button" class="primary record-primary" title="Record up to 20 seconds of the blend around the cut, with sound, then download it">Record and download</button>
      <button id="btn-record-stop" type="button" title="Stop now and keep what was recorded" disabled>Stop</button>
      <button id="btn-record-cancel" type="button" title="Stop and throw the recording away" disabled>Cancel</button>
    </div>
    <div id="share-record-note" class="status"></div>
    <div id="share-progress" class="readout"></div>
    <div id="share-report" class="readout" role="status"></div>
    <div id="share-check" class="readout" role="status"></div>
    <a id="lnk-share-download" class="share-download button-link" hidden>Download</a>
    <div id="share-error" class="error" role="alert"></div>
  </div>
</section>
`;

/** The extras, shown inside the collapsed "More options" section: format, Record from here and the details. */
export const SHARE_OPTIONS_MARKUP = `
<section class="panel" id="share-options" aria-labelledby="share-options-heading">
  <h2 id="share-options-heading">Recording options</h2>
  <p class="hint">Record from the current position instead of around the cut, choose the file format, and see what will be recorded.</p>
  <fieldset id="share-format" class="share-format" hidden>
    <legend>Recording format</legend>
    <label class="checkbox-row"><input type="radio" name="share-format" id="rad-format-webm" value="WebM" checked /> WebM</label>
    <label class="checkbox-row"><input type="radio" name="share-format" id="rad-format-mp4" value="MP4" /> MP4</label>
    <div id="share-format-note" class="status"></div>
  </fieldset>
  <div id="share-format-single" class="status"></div>
  <div class="share-buttons">
    <button id="btn-record-here" type="button" title="Record up to 20 seconds from the current position, with sound">Record from here</button>
  </div>
  <div id="share-window-readout" class="readout" role="status"></div>
  <div id="share-fps" class="status" role="status"></div>
</section>
`;
function messageOf(e: unknown): string {
  return e instanceof Error && e.message ? e.message : String(e) || 'unknown error';
}

function seconds(ms: number): string {
  const s = ms / 1000;
  return Number.isInteger(s) ? String(s) : s.toFixed(1);
}

function megabytes(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function mountSharePanel(root: HTMLElement, host: SharePanelHost, deps: SharePanelDeps = {}): SharePanel {
  const q = <T extends HTMLElement>(id: string) => (root.querySelector<T>(`#${id}`) ?? deps.optionsRoot?.querySelector<T>(`#${id}`))!;
  const controls = q('share-controls');
  const supportMessage = q('share-support-message');
  const formatSet = q('share-format');
  const radios: Record<Container, HTMLInputElement> = { WebM: q('rad-format-webm'), MP4: q('rad-format-mp4') };
  const recordBtn = q<HTMLButtonElement>('btn-record');
  const hereBtn = q<HTMLButtonElement>('btn-record-here');
  const windowReadout = q('share-window-readout');
  const fpsEl = q('share-fps');
  const stopBtn = q<HTMLButtonElement>('btn-record-stop');
  const cancelBtn = q<HTMLButtonElement>('btn-record-cancel');
  const recordNote = q('share-record-note');
  const progressEl = q('share-progress');
  const reportEl = q('share-report');
  const checkEl = q('share-check');
  const errorEl = q('share-error');
  const link = q<HTMLAnchorElement>('lnk-share-download');

  const support: RecordingSupport = deps.support ?? recordingSupportStatus();
  const makeRecorder = deps.createRecorder ?? createRecorder;
  const revoke =
    deps.revokeObjectURL ??
    ((url: string) => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    });

  let recording = false;
  let finishing = false; // stopped (by the user or at the end); the checks are running
  let recorder: RecorderHandle | null = null;
  let tap: AudioTap | null = null;
  let objectUrl: string | null = null;
  let session = 0;

  // ---- unsupported browser (35.1, 35.2): no Record control, a visible message ----
  if (!support.supported) {
    controls.hidden = true;
    q('share-options').hidden = true;
    supportMessage.textContent = support.message;
    return { refresh(): void {}, reset(): void {}, isRecording: () => false };
  }
  const formats = support.formats;

  function pickedContainer(): Container | undefined {
    return radios.MP4.checked ? 'MP4' : radios.WebM.checked ? 'WebM' : undefined;
  }

  // ---- format picker (34.4, 34.5, 34.6) ----
  const initial = formatChoice(formats);
  formatSet.hidden = !initial.showPicker;
  q('share-format-note').textContent = initial.note ?? '';
  q('share-format-single').textContent = initial.singleFormatLine ?? '';

  function dropClip(): void {
    if (objectUrl !== null) {
      try { revoke(objectUrl); } catch { /* already revoked */ }
      objectUrl = null;
    }
    link.hidden = true;
    link.textContent = 'Download';
    reportEl.textContent = '';
    checkEl.textContent = '';
  }

  // ---- record windows (45, 46) ----
  const FRAME_RATE = 30;
  /** Snaps the window start to a frame, so the recording starts on a Pose_Frame (45.6). */
  function snapped(w: RecordWindow, outputSeconds: number): RecordWindow {
    const start = Math.round(w.startSeconds * FRAME_RATE) / FRAME_RATE;
    const end = Math.min(outputSeconds, w.endSeconds + (start - w.startSeconds));
    return { ...w, startSeconds: start, endSeconds: Math.max(start, end) };
  }

  function windows(): { out: number; centred: RecordWindow; here: RecordWindow; tooShort: boolean } {
    const out = host.outputLengthSeconds();
    const ts = host.transitionStartSeconds?.() ?? 0;
    const te = host.transitionEndSeconds?.() ?? ts;
    const centred = snapped(centredRecordWindow(out, ts, te, MAX_RECORDING_SECONDS), out);
    const h = fromHereRecordWindow(out, host.positionSeconds?.() ?? 0, MAX_RECORDING_SECONDS, MIN_RECORDING_SECONDS, ts, te);
    return { out, centred, here: snapped(h.window, out), tooShort: h.tooShort };
  }

  const s1 = (n: number): string => n.toFixed(1);
  function windowText(w: RecordWindow): string {
    return `${s1(w.startSeconds)} s to ${s1(w.endSeconds)} s (${s1(w.endSeconds - w.startSeconds)} s)`;
  }

  // ---- capture rate (49.11, 49.12): probed once for the canvas size, shown before recording ----
  let captureRate: number | null | undefined;
  let captureProbeSize = '';
  function probeCaptureRate(): void {
    const size = `${host.canvas.width}x${host.canvas.height}`;
    if (captureRate !== undefined && size === captureProbeSize) return;
    captureProbeSize = size;
    try {
      captureRate = chooseCaptureRate(canvasCaptureProbe(host.canvas as unknown as Parameters<typeof canvasCaptureProbe>[0]), CAPTURE_RATES);
    } catch {
      captureRate = null;
    }
    fpsEl.textContent = captureRate === null
      ? 'This browser accepts none of the capture rates 60, 30, 25, 20 or 15 frames per second.'
      : `Recording at ${captureRate} frames per second`;
  }

  function setBusy(busy: boolean): void {
    recording = busy;
    radios.WebM.disabled = busy;
    radios.MP4.disabled = busy;
    stopBtn.disabled = !busy || finishing;
    cancelBtn.disabled = !busy || finishing;
    host.lockControls(busy);
    refresh();
  }

  function refresh(): void {
    const reason = recording ? null : host.blocker();
    const w = windows();
    recordBtn.disabled = recording || reason !== null || !(w.out > 0);
    hereBtn.disabled = recording || reason !== null || !(w.out > 0) || w.tooShort;
    recordNote.textContent = reason ?? (!recording && w.out > 0 && w.tooShort
      ? `Record from here needs at least ${MIN_RECORDING_SECONDS} second left after the current position.`
      : '');
    if (w.out > 0) {
      windowReadout.textContent =
        `Record window ${windowText(w.centred)}: ${s1(w.centred.beforeCutSeconds)} s before the cut, ` +
        `${s1(w.centred.afterTransitionSeconds)} s after the transition. ` +
        `Record from here: ${w.tooShort ? 'too short' : windowText(w.here)}.`;
      probeCaptureRate();
    } else {
      windowReadout.textContent = '';
    }
    host.onWindowChange?.(w.out > 0 ? w.centred : null);
  }

  function endSession(): void {
    session++;
    finishing = false;
    recorder = null;
    const t = tap;
    tap = null;
    try { t?.release(); } catch { /* the node is already gone */ }
    progressEl.textContent = '';
    setBusy(false);
  }

  function showFailure(message: string): void {
    errorEl.textContent = message;
  }

  function onComplete(result: RecordingResult): void {
    const size = megabytes(result.blob.size);
    reportEl.textContent = `${result.format.message} (${result.fileName}, ${size}, ${result.recordedSeconds.toFixed(1)} s).`;
    checkEl.textContent = result.verification.message;
    if (result.verification.overall === 'failed') {
      showFailure(`The recording was not offered for download. ${result.verification.message}`);
    }
    if (result.objectUrl !== null && result.verification.overall !== 'failed') {
      objectUrl = result.objectUrl;
      link.href = result.objectUrl;
      link.download = result.fileName;
      link.textContent = `Download ${result.fileName}`;
      link.hidden = false;
    } else if (result.objectUrl !== null) {
      try { revoke(result.objectUrl); } catch { /* ignore */ }
    }
    endSession();
    if (!link.hidden && typeof link.focus === 'function') link.focus();
  }

  /** Starts a recording of `win`. Shared by Record (the centred window) and Record from here (46.1). */
  function startRecording(win: RecordWindow): void {
    if (recording) return;
    errorEl.textContent = '';
    const reason = host.blocker();
    if (reason !== null) {
      showFailure(reason);
      refresh();
      return;
    }
    const chosen = formatChoice(formats, pickedContainer()).selected;
    if (!chosen) {
      showFailure('Recording failed: no recording format is available.');
      return;
    }
    // The AudioContext is created here, inside the click, so the browser lets it run.
    const opened = host.openAudioTap();
    if ('error' in opened) {
      showFailure(opened.error);
      return;
    }
    dropClip();
    tap = opened;
    const mine = ++session;
    finishing = false;
    let rec: RecorderHandle;
    try {
      rec = makeRecorder(host.canvas, opened.destination, chosen.mimeType, {
        outputLengthSeconds: host.outputLengthSeconds(),
        chosen: chosen.container,
        window: { startSeconds: win.startSeconds, endSeconds: win.endSeconds },
        ...(typeof captureRate === 'number' ? { captureFps: captureRate } : {}),
        restartPlayback: (startSeconds: number) => host.restartPlayback(startSeconds),
        now: () => host.audioClockMs(),
      });
    } catch (e) {
      endSession();
      showFailure(`Recording failed: ${messageOf(e)}`);
      return;
    }
    recorder = rec;
    rec.onProgress((elapsed, max) => {
      if (mine !== session) return;
      progressEl.textContent = `Recording ${seconds(elapsed)} / ${seconds(max)} s`;
      if (elapsed >= max && !finishing) {
        finishing = true;
        stopBtn.disabled = true;
        cancelBtn.disabled = true;
        progressEl.textContent += ' (checking the recording)';
      }
    });
    rec.onComplete((result) => {
      if (mine === session) onComplete(result);
    });
    rec.onError((message) => {
      if (mine !== session) return;
      endSession();
      showFailure(message);
    });
    setBusy(true);
    rec.start(); // rewinds to frame 0 and plays; a failure arrives through onError
    if (mine === session && recording) {
      const lengthMs = Math.min((win.endSeconds - win.startSeconds) * 1000, MAX_RECORDING_MS);
      progressEl.textContent = 'Recording 0 / ' + seconds(lengthMs) + ' s';
    }
  }

  recordBtn.addEventListener('click', () => startRecording(windows().centred));
  hereBtn.addEventListener('click', () => {
    const w = windows();
    if (w.tooShort) { refresh(); return; }
    startRecording(w.here);
  });
  stopBtn.addEventListener('click', () => {
    if (!recording || finishing || !recorder) return;
    finishing = true;
    stopBtn.disabled = true;
    cancelBtn.disabled = true;
    progressEl.textContent = 'Stopped. Checking the recording...';
    recorder.stop();
  });
  cancelBtn.addEventListener('click', () => {
    if (!recording || finishing || !recorder) return;
    const rec = recorder;
    endSession(); // later events of this recorder are ignored
    rec.cancel();
    dropClip();
    reportEl.textContent = 'Recording cancelled. Nothing was kept.';
  });

  refresh();

  return {
    refresh,
    reset(): void {
      if (recording && recorder) {
        const rec = recorder;
        endSession();
        rec.cancel();
      }
      dropClip();
      errorEl.textContent = '';
      progressEl.textContent = '';
      refresh();
    },
    isRecording: () => recording,
  };
}
