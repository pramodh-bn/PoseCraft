import './styles.css';
import type { Clip } from './blend/types';
import { MIN_TRANSITION_LENGTH } from './blend/constants';
import { checkModel } from './extract/modelCheck';
import { createPoseLandmarker, Pose_Extractor, type RawClip } from './extract/poseExtractor';
import { EXPORT_COMMAND_HINT, parseSampleClip, SampleClipError } from './extract/sampleClip';
import { loadVideo } from './extract/loadVideo';
import { fillGaps, smoothClip } from './extract/smoothing';
import { clipTooShortErrors } from './ui/transitionSettings';
import { createBlendPage, type ClipFiles, type VideoSizes } from './ui/blendPage';

export type ClipSlot = 'A' | 'B';

/** Page state that task 7.2 builds on. A slot is null until its clip is ready. */
export interface PageState {
  clipA: Clip | null;
  clipB: Clip | null;
  /** True only when both clips are ready and neither is rejected (Requirement 10.14). */
  blendingEnabled: boolean;
}

export const state: PageState = { clipA: null, clipB: null, blendingEnabled: false };

/** Pixel size of each loaded video, used for the Drawing_Areas (Requirement 7.10). */
export const videoSizes: VideoSizes = { a: null, b: null };

type BothReadyHook = (clipA: Clip, clipB: Clip, files: ClipFiles) => void;
type ClipsClearedHook = () => void;

let onBothReady: BothReadyHook = () => {};
let onClipsCleared: ClipsClearedHook = () => {};

/** Task 7.2 registers here: called when both clips are ready and blending is allowed. */
export function setBothReadyHook(hook: BothReadyHook): void { onBothReady = hook; }
/** Called when a clip is discarded so 7.2 can tear down the blend. */
export function setClipsClearedHook(hook: ClipsClearedHook): void { onClipsCleared = hook; }

/** Uploaded video File per slot, kept for audio decoding. Null for samples (no audio). */
const clipFiles: ClipFiles = { A: null, B: null };

const generation: Record<ClipSlot, number> = { A: 0, B: 0 };

function el(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing element #${id}`);
  return e;
}

function setStatus(slot: ClipSlot, text: string): void {
  el(`status-${slot.toLowerCase()}`).textContent = text;
}

function setError(slot: ClipSlot, text: string): void {
  el(`error-${slot.toLowerCase()}`).textContent = text;
}

/** Labels the slot's file input as holding a sample clip, or restores the native file name text. */
function setSampleLabel(slot: ClipSlot, loaded: boolean): void {
  const s = slot.toLowerCase();
  el(`file-${s}`).classList.toggle('sample-loaded', loaded);
  el(`sample-label-${s}`).textContent = loaded ? `Sample dancer ${slot} loaded` : '';
}

function setClip(slot: ClipSlot, clip: Clip | null): void {
  if (slot === 'A') state.clipA = clip; else state.clipB = clip;
}

function refreshBlendingState(): void {
  const { clipA, clipB } = state;
  const wasEnabled = state.blendingEnabled;
  state.blendingEnabled = false;
  if (clipA && clipB) {
    const errors = clipTooShortErrors(clipA, clipB);
    if (errors.length > 0) {
      el('global-status').textContent = errors.join(' ');
      return;
    }
    el('global-status').textContent = '';
    state.blendingEnabled = true;
    onBothReady(clipA, clipB, { A: clipFiles.A, B: clipFiles.B });
  } else if (wasEnabled) {
    onClipsCleared();
  }
}

/** Discards the slot's previous clip and starts a new load. Returns a staleness check. */
function beginSlot(slot: ClipSlot): () => boolean {
  const gen = ++generation[slot];
  const stale = () => gen !== generation[slot];
  clipFiles[slot] = null;

  // Discard the previous clip (Requirement 3.5).
  const hadClip = (slot === 'A' ? state.clipA : state.clipB) !== null;
  setClip(slot, null);
  setError(slot, '');
  setStatus(slot, '');
  setSampleLabel(slot, false);
  if (hadClip || state.blendingEnabled) {
    state.blendingEnabled = false;
    onClipsCleared();
  }
  el('global-status').textContent = '';
  return stale;
}

/** Shared by uploads and samples: smoothing, gap filling, status, and blend hooks. */
function processRawClip(slot: ClipSlot, raw: RawClip, size: { width: number; height: number }, source: string): void {
  if (slot === 'A') videoSizes.a = size; else videoSizes.b = size;

  const { filled, stats } = fillGaps(smoothClip(raw.frames));
  const total = raw.frames.length;
  if (stats.missing === total) {
    // No Detected_Frame at all (Requirement 5.8).
    setStatus(slot, `Clip ${slot}: ${total} frames, Missing ${stats.missing}`);
    setError(slot, `Clip ${slot}: no pose was detected in any frame ("${source}"). Blending is disabled.`);
    return;
  }

  const clip: Clip = {
    frames: filled.map((f) => f.pose),
    sources: filled.map((f) => f.source),
  };
  setStatus(
    slot,
    `Clip ${slot}: ${total} / ${total} frames processed. Missing ${stats.missing}, filled ${stats.filled}, unfilled ${stats.unfilled}`,
  );
  if (clip.frames.length < MIN_TRANSITION_LENGTH) {
    setError(slot, `Clip ${slot} has ${clip.frames.length} frames; at least ${MIN_TRANSITION_LENGTH} are required. Blending is disabled.`);
  }
  setClip(slot, clip);
  refreshBlendingState();
}

async function handleFile(slot: ClipSlot, file: File): Promise<void> {
  const stale = beginSlot(slot);
  clipFiles[slot] = file;

  const url = URL.createObjectURL(file);
  try {
    const modelError = await checkModel();
    if (stale()) return;
    if (modelError) { setError(slot, modelError); return; }

    let video: HTMLVideoElement;
    try {
      video = await loadVideo(url);
    } catch {
      if (!stale()) setError(slot, `Clip ${slot}: could not decode video file "${file.name}".`);
      return;
    }
    if (stale()) return;
    const size = { width: video.videoWidth, height: video.videoHeight };
    if (slot === 'A') videoSizes.a = size; else videoSizes.b = size;

    let landmarker;
    try {
      landmarker = await createPoseLandmarker();
    } catch (e) {
      if (!stale()) setError(slot, `Pose_Landmarker initialisation failed: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }

    try {
      if (stale()) return;
      setStatus(slot, `Clip ${slot}: extracting...`);
      const raw = await new Pose_Extractor(landmarker).extract(video, (p) => {
        if (!stale()) setStatus(slot, `Clip ${slot}: ${p.processed} / ${p.total} frames processed`);
      });
      if (stale()) return;
      processRawClip(slot, raw, size, file.name);
    } catch (e) {
      if (!stale()) setError(slot, `Clip ${slot}: extraction failed for "${file.name}": ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      landmarker.close();
    }
  } finally {
    URL.revokeObjectURL(url);
  }
}

const SAMPLE_FILES: Record<ClipSlot, string> = { A: 'a.json', B: 'b.json' };

async function loadSample(slot: ClipSlot): Promise<void> {
  const stale = beginSlot(slot);
  const name = SAMPLE_FILES[slot];
  const url = `${import.meta.env.BASE_URL}samples/${name}`;
  const hint = `Run: ${EXPORT_COMMAND_HINT}`;
  setStatus(slot, `Clip ${slot}: loading sample ${name}...`);
  try {
    let text: string;
    try {
      const res = await fetch(url);
      if (stale()) return;
      if (!res.ok) {
        setStatus(slot, '');
        setError(slot, `Clip ${slot}: sample file "${name}" could not be loaded (HTTP ${res.status}). ${hint}`);
        return;
      }
      text = await res.text();
    } catch {
      if (!stale()) {
        setStatus(slot, '');
        setError(slot, `Clip ${slot}: sample file "${name}" could not be fetched. ${hint}`);
      }
      return;
    }
    if (stale()) return;
    try {
      const { raw, meta } = parseSampleClip(text, name);
      processRawClip(slot, raw, { width: meta.videoWidth, height: meta.videoHeight }, name);
      if (!stale() && (slot === 'A' ? state.clipA : state.clipB)) setSampleLabel(slot, true);
    } catch (e) {
      setStatus(slot, '');
      if (e instanceof SampleClipError && e.kind === 'invalid-json') {
        // Vite serves index.html with 200 for missing static files.
        setError(slot, `Clip ${slot}: sample file "${name}" is missing or not valid JSON. ${hint}`);
      } else {
        setError(slot, e instanceof Error ? e.message : String(e));
      }
    }
  } catch (e) {
    if (!stale()) setError(slot, `Clip ${slot}: sample "${name}" failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}
function bindInput(slot: ClipSlot): void {
  const input = el(`file-${slot.toLowerCase()}`) as HTMLInputElement;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void handleFile(slot, file);
  });
}

const blendPage = createBlendPage(el('app'), () => videoSizes);
setBothReadyHook((a, b, files) => blendPage.show(a, b, files));
setClipsClearedHook(() => blendPage.clear());

bindInput('A');
bindInput('B');
el('sample-button').addEventListener('click', () => {
  void loadSample('A');
  void loadSample('B');
});
