import './styles.css';
import type { Clip } from './blend/types';
import { MIN_TRANSITION_LENGTH } from './blend/constants';
import { checkModel } from './extract/modelCheck';
import { ExtractionError, extractWithFallback, type DelegateInfo, type RawClip } from './extract/poseExtractor';
import { MIN_CLIP_SECONDS, trimWindow, type TrimInfo } from './extract/trimWindow';
import { EXPORT_COMMAND_HINT, parseSampleClip, SampleClipError } from './extract/sampleClip';
import { loadVideo, releaseVideo } from './extract/loadVideo';
import { fillGaps, smoothClip } from './extract/smoothing';
import { clipTooShortErrors } from './ui/transitionSettings';
import { createBlendPage, type ClipFiles, type VideoSizes } from './ui/blendPage';
import { swapSlots, type SlotData, type SlotPair } from './ui/swapClips';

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

/** Seconds of the source video where each Clip starts (the trim start). 0 for untrimmed videos and samples. */
const clipOffsets: Record<ClipSlot, number> = { A: 0, B: 0 };

/** Delegate text shown in the slot status, for example " (GPU)". Empty for samples. */
const delegateText: Record<ClipSlot, string> = { A: '', B: '' };

const generation: Record<ClipSlot, number> = { A: 0, B: 0 };
/** Numbers the file loads of a slot, so a slower earlier load cannot replace a later one. */
const loadTicket: Record<ClipSlot, number> = { A: 0, B: 0 };

/** The delegate in use (Requirement 47.3): GPU, or CPU with the reason the GPU was not used. */
export function delegateLabel(info: DelegateInfo): string {
  if (info.delegate === 'GPU') return ' (GPU)';
  return info.fallbackCause ? ` (CPU, GPU unavailable: ${info.fallbackCause})` : ' (CPU)';
}

/** The trim note of a slot (Requirement 48.6). */
export function trimNoteText(slot: ClipSlot, trim: TrimInfo): string {
  const s = (n: number) => n.toFixed(1);
  return trim.trimmed
    ? `Clip ${slot} trimmed: using ${s(trim.startSeconds)} s to ${s(trim.endSeconds)} s of a ${s(trim.sourceSeconds)} s video`
    : `Clip ${slot}: whole video used (${s(trim.sourceSeconds)} s, not trimmed)`;
}

function setTrimNote(slot: ClipSlot, text: string): void {
  el(`trim-note-${slot.toLowerCase()}`).textContent = text;
}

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

/** The swap button works only while both clips are loaded and blending is allowed. */
function syncSwapButton(): void {
  (el('swap-button') as HTMLButtonElement).disabled = !state.blendingEnabled;
}

function refreshBlendingState(): void {
  refreshBlendingStateInner();
  syncSwapButton();
}

function refreshBlendingStateInner(): void {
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
    onBothReady(clipA, clipB, { A: clipFiles.A, B: clipFiles.B, offsets: { A: clipOffsets.A, B: clipOffsets.B } });
  } else if (wasEnabled) {
    onClipsCleared();
  }
}

/** Discards the slot's previous clip and starts a new load. Returns a staleness check. */
function beginSlot(slot: ClipSlot): () => boolean {
  const gen = ++generation[slot];
  const stale = () => gen !== generation[slot];
  clipFiles[slot] = null;
  clipOffsets[slot] = 0;
  delegateText[slot] = '';
  setTrimNote(slot, '');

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
  syncSwapButton();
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
    setError(slot, `Clip ${slot}: no dancer was found in "${source}". Try a clip where the whole body is visible. Blending is disabled.`);
    return;
  }

  const clip: Clip = {
    frames: filled.map((f) => f.pose),
    sources: filled.map((f) => f.source),
  };
  setStatus(
    slot,
    `Clip ${slot}${delegateText[slot]}: ${total} / ${total} frames processed. Missing ${stats.missing}, filled ${stats.filled}, unfilled ${stats.unfilled}`,
  );
  if (clip.frames.length < MIN_TRANSITION_LENGTH) {
    setError(slot, `Clip ${slot} has ${clip.frames.length} frames; at least ${MIN_TRANSITION_LENGTH} are required. Blending is disabled.`);
  }
  setClip(slot, clip);
  refreshBlendingState();
}

async function handleFile(slot: ClipSlot, file: File): Promise<void> {
  const ticket = ++loadTicket[slot];
  const url = URL.createObjectURL(file);
  let video: HTMLVideoElement | null = null;
  try {
    // Show something at once: iOS Safari can take a long time (or never) to open a video.
    setError(slot, '');
    setStatus(slot, `Clip ${slot}: opening the video...`);
    // Load the video first: a video under the minimum length is rejected before the previous Clip is
    // discarded, so that Clip stays (Requirement 48.7).
    let timedOut = false;
    try {
      video = await loadVideo(url);
    } catch (e) {
      video = null;
      timedOut = (e as { kind?: string } | null)?.kind === 'timeout';
    }
    if (ticket !== loadTicket[slot]) return;
    if (timedOut) {
      setStatus(slot, '');
      setError(slot, `Clip ${slot}: "${file.name}" did not open in time on this browser. Try "Try with sample dancers", or use a desktop browser.`);
      return;
    }
    const trim = video ? trimWindow(slot, video.duration) : null;
    if (video && trim && 'rejected' in trim) {
      const length = Number.isFinite(video.duration) ? `${video.duration.toFixed(1)} s long` : 'of unknown length';
      setError(slot, `Clip ${slot}: ${file.name} is ${length}. The minimum is ${MIN_CLIP_SECONDS} s.`);
      return;
    }

    const stale = beginSlot(slot);
    clipFiles[slot] = file;
    if (!video || !trim || 'rejected' in trim) {
      setError(slot, `Clip ${slot}: "${file.name}" is not a video this browser can read. Choose an MP4 or WebM dance video.`);
      return;
    }
    setTrimNote(slot, trimNoteText(slot, trim));

    const modelError = await checkModel();
    if (stale()) return;
    if (modelError) { setError(slot, modelError); return; }

    const size = { width: video.videoWidth, height: video.videoHeight };
    if (slot === 'A') videoSizes.a = size; else videoSizes.b = size;

    let started = false;
    try {
      setStatus(slot, `Clip ${slot}: starting...`);
      const { raw } = await extractWithFallback(
        video,
        (p) => {
          started = true;
          if (!stale()) setStatus(slot, `Clip ${slot}${delegateText[slot]}: reading the dancer, ${p.processed} of ${p.total} frames`);
        },
        {
          ...(trim.trimmed ? { range: { startSeconds: trim.startSeconds, endSeconds: trim.endSeconds } } : {}),
          onDelegate: (info) => {
            if (stale()) return;
            delegateText[slot] = delegateLabel(info);
            setStatus(slot, `Clip ${slot}${delegateText[slot]}: extracting...`);
          },
        },
      );
      if (stale()) return;
      clipOffsets[slot] = raw.startSeconds ?? 0; // the clip audio starts here (48.5)
      processRawClip(slot, raw, size, file.name);
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if (!stale()) {
        if (e instanceof ExtractionError) {
          setStatus(slot, '');
          setError(slot, e.kind === 'seek-timeout'
            ? `Clip ${slot}: "${file.name}" stopped responding while reading frames (${text}). Try "Try with sample dancers", or use a desktop browser.`
            : `Clip ${slot}: "${file.name}" reports no usable length. Try another file, "Try with sample dancers", or a desktop browser.`);
          return;
        }
        setStatus(slot, '');
        setError(slot, started
          ? `Clip ${slot}: extraction failed for "${file.name}": ${text}`
          : `Clip ${slot}: the dancer-tracking model could not start (${text}). Reload the page and try again.`);
      }
    }
  } finally {
    if (video) releaseVideo(video);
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
      setTrimNote(slot, 'Sample clip, not trimmed');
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

function readSlot(slot: ClipSlot): SlotData {
  const s = slot.toLowerCase();
  return {
    clip: slot === 'A' ? state.clipA : state.clipB,
    file: clipFiles[slot],
    offset: clipOffsets[slot],
    size: slot === 'A' ? videoSizes.a : videoSizes.b,
    delegateText: delegateText[slot],
    status: el(`status-${s}`).textContent ?? '',
    trimNote: el(`trim-note-${s}`).textContent ?? '',
    error: el(`error-${s}`).textContent ?? '',
    sampleLabel: el(`sample-label-${s}`).textContent ?? '',
    sampleLoaded: el(`file-${s}`).classList.contains('sample-loaded'),
  };
}

function writeSlot(slot: ClipSlot, d: SlotData): void {
  const s = slot.toLowerCase();
  setClip(slot, d.clip);
  clipFiles[slot] = d.file;
  clipOffsets[slot] = d.offset;
  if (slot === 'A') videoSizes.a = d.size; else videoSizes.b = d.size;
  delegateText[slot] = d.delegateText;
  setStatus(slot, d.status);
  setTrimNote(slot, d.trimNote);
  setError(slot, d.error);
  el(`sample-label-${s}`).textContent = d.sampleLabel;
  el(`file-${s}`).classList.toggle('sample-loaded', d.sampleLoaded);
}

/** Makes each file input show the file of its new clip. Browsers that refuse to set `files` keep the old names. */
function swapFileInputs(): void {
  try {
    const a = el('file-a') as HTMLInputElement;
    const b = el('file-b') as HTMLInputElement;
    const fa = a.files;
    const fb = b.files;
    const list = (src: FileList | null): FileList => {
      const dt = new DataTransfer();
      if (src && src[0]) dt.items.add(src[0]);
      return dt.files;
    };
    a.files = list(fb);
    b.files = list(fa);
  } catch {
    // No DataTransfer here (or a read-only input): the pair itself is swapped all the same.
  }
}

/** Swaps Clip A and Clip B in the page state, then re-runs the load pipeline without extracting again. */
export function swapClips(): void {
  if (!state.blendingEnabled || !state.clipA || !state.clipB) return;
  const before: SlotPair = { A: readSlot('A'), B: readSlot('B') };
  const after = swapSlots(before);
  writeSlot('A', after.A);
  writeSlot('B', after.B);
  swapFileInputs();
  blendPage.swap({ A: clipFiles.A, B: clipFiles.B, offsets: { A: clipOffsets.A, B: clipOffsets.B } });
  syncSwapButton();
}

const blendPage = createBlendPage(el('app'), () => videoSizes);
setBothReadyHook((a, b, files) => { blendPage.show(a, b, files); blendPage.revealViews(); });
setClipsClearedHook(() => blendPage.clear());

bindInput('A');
bindInput('B');
el('swap-button').addEventListener('click', swapClips);
el('sample-button').addEventListener('click', () => {
  void loadSample('A');
  void loadSample('B');
});
