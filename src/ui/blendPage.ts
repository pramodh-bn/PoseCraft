import { scaleClip, toOutputFrames } from '../blend/timeScale';
import { Blender, BlendError, FitConstraintError, TransitionLengthError } from '../blend/blender';
import { MAX_TRANSITION_LENGTH } from '../blend/constants';
import { SKELETON_BONES } from '../blend/skeleton';
import type { Clip, FrameSource, PoseFrame, TransitionSettings } from '../blend/types';
import { easeInOut } from '../blend/easing';
import { poseAt } from '../blend/interpolatePose';
import { recordWindowGradient, type RecordWindow } from '../share/recordWindow';
import { DrawBudget } from './drawBudget';
import { DEFAULT_TRANSITION_LENGTH } from '../extract/cutPointSearch';
import { estimateMotionTempo } from '../extract/motionTempo';
import {
  BEAT_AWARE_DEFAULT,
  findBarBoundaryCut,
  findBeatAwareCut,
  type BeatAwareResult,
  type CutReport,
} from '../extract/beatPhase';
import type { ClipTempo } from '../tempo/tempoTypes';
import { buildBeatInputs, type BeatInputs } from '../tempo/beatInputs';
import { selectTempoSource } from '../tempo/tempoSource';
import { AUDIO_PANEL_MARKUP, mountAudioPanel, type AudioPlan, type AudioPanel } from './audioPanel';
import { mountSharePanel, SHARE_OPTIONS_MARKUP, SHARE_PRIMARY_MARKUP, type SharePanel } from './sharePanel';
import { createWorkerDetector, decodeClipAudio, detectSeparateAudioFile, type AudioOutcome } from '../audio/audioBeat';
import { buildTempoPanelModel, mountTempoPanel, NO_BEAT_MESSAGE, type ClipId, type TempoPanel, type TempoPanelInput } from './tempoPanel';
import {
  drawingAreaFor,
  drawStickFigure,
  type FigureExtras,
  transitionWindowGradient,
  viewScale,
} from './canvasView';
import {
  BEAT_AWARE_LABEL,
  BEAT_AWARE_NO_BEAT_LABEL,
  buildComparisonFromTempo,
  buildComparisonViews,
  comparisonLength,
  HARD_CUT_LABEL,
  PLAIN_INTERPOLATION_LABEL,
  type ComparisonViews,
} from './comparisonView';
import { drawFrankensteinFigure } from './frankensteinFigure';
import { drawSkeletonFigure } from './skeletonFigure';
import {
  advance,
  createPlaybackState,
  followClock,
  nearestFrame,
  pause,
  play,
  PLAYBACK_FPS,
  playbackPosition,
  scrub,
  setLength,
  viewFrameIndexB,
  viewPositionA,
  viewPositionB,
  type PlaybackState,
} from './playback';
import {
  boneKey,
  computeDepthCueAt,
  computeFacing,
  hipBounceOf,
  medianBoneLengths,
  medianHipY,
  type BoneLengths,
  type DepthCue,
  type DrawingArea,
  type Facing,
} from './projection';
import {
  applySetting,
  remapSettingsByScale,
  restoreProposed,
  unfilledBoundaryWarnings,
  type SettingControl,
} from './transitionSettings';

export interface VideoSize { width: number; height: number }
export interface VideoSizes { a: VideoSize | null; b: VideoSize | null }
/** The uploaded video File of each slot, or null for a sample Clip (sample pose JSON has no audio). */
export interface ClipFiles {
  A: File | null;
  B: File | null;
  /** Seconds of each source video where its Clip starts (the trim start, 48.5). Missing means 0. */
  offsets?: { A: number; B: number };
}

type FigureStyle = 'skeleton' | 'frankenstein' | 'stick';
const FIGURE_STYLE_LABEL: Record<FigureStyle, string> = { skeleton: 'Figure: Skeleton', frankenstein: 'Figure: Frankenstein', stick: 'Figure: Stick figure' };
const FIGURE_STYLE_NEXT: Record<FigureStyle, FigureStyle> = { skeleton: 'frankenstein', frankenstein: 'stick', stick: 'skeleton' };
function nextFigureStyle(s: FigureStyle): FigureStyle { return FIGURE_STYLE_NEXT[s]; }
const MAX_VIEW_W = 450;
const MAX_VIEW_H = 640;
const MIN_VIEW_H = 240;
const VIEW_CHROME_H = 410; // leaves room for the Record and download button and the playback bar under the views
const VIEW_CHROME_W = 26;
const VIEW_GAP = 20;

export const BLEND_PAGE_MARKUP = `
<section class="group" aria-labelledby="watch-heading">
  <div class="section-top"><div class="eyebrow">02 <span>/</span> Preview</div><h2 id="watch-heading" class="group-title">Watch</h2></div>
  <div id="views" class="views">
    <div class="view"><div class="view-label" id="lbl-a">Clip A</div><div class="stage"><canvas id="cv-a" role="img" aria-label="Clip A dancer"></canvas><span class="floor-line" aria-hidden="true"></span></div></div>
    <div class="view"><div class="view-label" id="lbl-b">Clip B</div><div class="stage"><canvas id="cv-b" role="img" aria-label="Clip B dancer"></canvas><span class="floor-line" aria-hidden="true"></span></div></div>
    <div class="view"><div class="view-label" id="lbl-blend">Blend</div><div class="stage"><canvas id="cv-blend" role="img" aria-label="The blended dancer"></canvas><span class="floor-line" aria-hidden="true"></span></div></div>
  </div>
  <div id="compare-note" class="clamp" role="status"></div>
  <div id="draw-budget-note" class="clamp" role="status"></div>
  <div id="blend-error" class="error" role="alert"></div>
  ${SHARE_PRIMARY_MARKUP}
  <div class="transport" role="group" aria-label="Playback">
    <div class="playback-row">
      <button id="btn-play" type="button" class="primary play-round" title="Play (Space)">Play</button>
      <button id="btn-pause" type="button" class="pause-round" title="Pause (Space)">Pause</button>
      <span id="frame-readout"></span>
    </div>
    <input id="scrub" type="range" min="0" max="0" value="0" step="1" aria-label="Scrub through the video" />
    <span id="scrub-legend" class="scrub-legend" title="Transition_Window">The blue band on the slider is where Clip A blends into Clip B</span>
  </div>
</section>
<details id="more-options" class="more-options">
  <summary><span class="eyebrow">04 <span>/</span> Optional</span> More options</summary>
  <p class="hint">Tempo, sound, how the cut is made, the figure style and the recording format. The defaults already work, so you can skip all of this.</p>
  <section class="panel" id="view-panel" aria-labelledby="view-heading">
    <h2 id="view-heading">Compare cuts and figure style</h2>
    <p class="hint">Switch to a side-by-side of a hard cut, a plain blend and the beat-aware blend, or change how the dancer is drawn.</p>
    <div class="view-options" role="group" aria-label="What to show">
      <span class="view-switch" role="group" aria-label="View">
        <button id="btn-view-clips" type="button" aria-pressed="true" title="Show Clip A, Clip B and the blend">Clips and blend</button>
        <button id="btn-view-compare" type="button" aria-pressed="false" title="Show the pair as a hard cut, a plain interpolation and a beat-aware blend">Compare cuts</button>
      </span>
      <button id="btn-figure" type="button" class="figure-style" data-figure-style="skeleton" title="Change the figure style: Skeleton, Frankenstein, Stick figure">Figure: Skeleton</button>
      <label class="follow-camera"><input id="chk-follow" type="checkbox" checked /> Follow camera</label>
      <span id="figure-note" class="figure-note">Fingers and toes are drawn, not tracked. They do not move on their own.</span>
    </div>
  </section>
  <p class="hint opt-hint">Tempo: PoseCraft finds each clip's tempo and speeds a clip up or down by at most 15 percent so the beats line up. Fix it by hand here if the estimate is wrong.</p>
  <div id="tempo-root"></div>
  <div id="tempo-note" class="clamp" role="status"></div>
  ${AUDIO_PANEL_MARKUP}
  <section class="panel" aria-labelledby="cut-heading">
    <h2 id="cut-heading">Fine-tune the cut</h2>
    <p class="hint">PoseCraft picks where to switch for you. Change it only if you want a different moment.</p>
    <div id="proposed" class="status"></div>
    <label>Cut style
      <select id="sel-cut-style">
        <option value="beat">Beat-aware (lands on a beat)</option>
        <option value="current">Plain (best pose match only)</option>
      </select>
    </label>
    <div id="cut-status" class="status" role="status"></div>
    <div id="cut-message" class="clamp" role="status"></div>
    <div id="bar-cut-message" class="clamp" role="status"></div>
    <details class="adv">
      <summary>Cut numbers (frames)</summary>
      <div id="cut-info" class="readout"></div>
      <div id="transition-controls" class="settings-grid">
        <label title="Transition_Start: where Clip A starts to blend out">Blend starts at frame <input id="in-start" type="number" step="1" /></label>
        <label title="Transition_Length: how long the blend lasts">Blend lasts (frames) <input id="in-length" type="number" step="1" /></label>
        <label title="B_Start: the frame of Clip B where the blend lands">Clip B picks up at frame <input id="in-bstart" type="number" step="1" /></label>
        <button id="btn-restore" type="button" title="Restore the proposed cut">Restore suggested cut</button>
      </div>
      <div id="settings-readout" class="readout"></div>
    </details>
    <div id="clamp-message" class="clamp"></div>
    <div id="boundary-warnings"></div>
  </section>
  ${SHARE_OPTIONS_MARKUP}
</details>
`;
function dpr(): number {
  return Math.max(1, window.devicePixelRatio || 1);
}

function fmt(frames: number): string {
  return `${(frames / PLAYBACK_FPS).toFixed(2)} s (${frames} frames)`;
}

const FRAME_RATE = 30;

function freshClipTempo(): ClipTempo {
  return { motion: null, audio: null, manualBpm: null, chosenSource: 'auto', octaveExponent: 0, beatOffsetMs: 0 };
}

function errorText(e: unknown): string {
  if (e instanceof BlendError || e instanceof FitConstraintError || e instanceof TransitionLengthError) {
    return `${e.name}: ${e.message}`;
  }
  return `Blend failed: ${e instanceof Error ? e.message : String(e)}`;
}

export interface BlendPage {
  show(clipA: Clip, clipB: Clip, files?: ClipFiles): void;
  /**
   * Swaps the shown pair (Clip A becomes Clip B and the reverse) and re-runs the load pipeline on the same Clip
   * objects: tempo, Working_BPM, scaling, cut search, Blender. Nothing is extracted again. Playback and any
   * recording stop first. `files` holds the already swapped files and offsets. Does nothing while no pair is shown.
   */
  swap(files?: ClipFiles): void;
  /** Scrolls the views into view (smooth, or instant under prefers-reduced-motion). */
  revealViews(): void;
  clear(): void;
}

/** Builds the blend UI inside `root`. Task 7.2: Blender, transition controls, playback, three views. */
/** Audio functions blendPage uses. Tests inject fakes; the defaults are the real browser ones. */
export interface BlendPageAudioDeps {
  decodeClipAudio: typeof decodeClipAudio;
  detectSeparateAudioFile: typeof detectSeparateAudioFile;
  createDetector: typeof createWorkerDetector;
  /** True when the browser can decode audio and run the detector worker. */
  audioSupported: () => boolean;
}

function browserAudioSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof OfflineAudioContext !== 'undefined';
}

export function createBlendPage(
  root: HTMLElement,
  getSizes: () => VideoSizes,
  audioDeps: Partial<BlendPageAudioDeps> = {},
): BlendPage {
  const audio: BlendPageAudioDeps = {
    decodeClipAudio,
    detectSeparateAudioFile,
    createDetector: createWorkerDetector,
    audioSupported: browserAudioSupported,
    ...audioDeps,
  };
  root.innerHTML = BLEND_PAGE_MARKUP;
  root.style.display = 'none';
  const q = <T extends HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const cvA = q<HTMLCanvasElement>('cv-a');
  const cvB = q<HTMLCanvasElement>('cv-b');
  const cvBlend = q<HTMLCanvasElement>('cv-blend');
  const scrubEl = q<HTMLInputElement>('scrub');
  const inputs: Record<SettingControl, HTMLInputElement> = {
    transitionStart: q<HTMLInputElement>('in-start'),
    transitionLength: q<HTMLInputElement>('in-length'),
    bStart: q<HTMLInputElement>('in-bstart'),
  };

  // Tempo state (stage M1). `origA` and `origB` are the Clips as extracted; `clipA` and `clipB`
  // are the tempo-scaled Clips that the Blender and the views use.
  let origA: Clip | null = null;
  let origB: Clip | null = null;
  let clipA: Clip | null = null;
  let clipB: Clip | null = null;
  let curScaleA = 1;
  let curScaleB = 1;
  let override: number | null = null;
  let settingsEdited = false;
  // Cut style (19.6, 22.3). BEAT_AWARE_DEFAULT decides the initial proposal.
  let cutStyle: 'beat' | 'current' = BEAT_AWARE_DEFAULT ? 'beat' : 'current';
  let lastBeat: BeatAwareResult | null = null;
  let cutTimer: ReturnType<typeof setTimeout> | null = null;
  const CUT_DEBOUNCE_MS = 100;
  // Audio flags per Clip (Usable_Audio with an audio estimate), set when audio analysis succeeds.
  const hasAudio = { A: false, B: false };
  // Failure messages per Clip (5.6). `showToken` invalidates audio runs of an earlier show() or clear().
  const audioMessages: Record<ClipId, string | null> = { A: null, B: null };
  let showToken = 0;
  // Per-slot request generation: every analyseAudio call takes the next number, and only the latest one may apply.
  const audioGeneration: Record<ClipId, number> = { A: 0, B: 0 };
  // Trim start of each Clip's source video in seconds (48.5): clip audio and the beat detector start there.
  const audioOffsets: Record<ClipId, number> = { A: 0, B: 0 };
  let proposed: TransitionSettings | null = null;
  let defaults: TransitionSettings | null = null;
  let settings: TransitionSettings | null = null;
  let blender: Blender | null = null;
  let playback: PlaybackState = createPlaybackState(0);
  let areaA: DrawingArea = { widthPx: MAX_VIEW_W, heightPx: MAX_VIEW_H };
  let areaB: DrawingArea = areaA;
  let scaleA = 0;
  let scaleB = 0;
  let rafId = 0;
  let lastT = 0;
  let dirty = true;
  let followCamera = true;
  // Depth_Cue and Hip_Bounce inputs (Requirement 43). One Median_Hip_Y per view, set in rebuild() whenever
  // the Clips, Transition_Settings or Speed_Scale change (43.13). `blendFrames` holds the Blender output of
  // the current settings so the 5-frame depth window can read the neighbours of a blend frame.
  type ViewKey = 'a' | 'b' | 'blend' | 'hard' | 'plain' | 'beat';
  const medianHip: Record<ViewKey, number> = { a: 0.5, b: 0.5, blend: 0.5, hard: 0.5, plain: 0.5, beat: 0.5 };
  let blendFrames: PoseFrame[] | null = null;
  let blendSourcesCache: FrameSource[] = [];
  // Last Depth_Cue per view, used as `previous` only while playback is continuous (43.16).
  const lastCue = new Map<ViewKey, DepthCue>();

  // Facing of a whole frame of a view, kept per frame because computeFacing replays up to 45 frames.
  // Cleared with the depth inputs whenever the frames of a view can have changed.
  const facingMemo = new Map<string, Facing>();
  function facingOf(key: ViewKey, frames: readonly PoseFrame[], sources: readonly FrameSource[], index: number): Facing {
    const k = `${key}:${index}`;
    let f = facingMemo.get(k);
    if (!f) {
      if (facingMemo.size > 4000) facingMemo.clear();
      f = computeFacing(frames, sources, index);
      facingMemo.set(k, f);
    }
    return f;
  }

  interface ViewDraw { pose: PoseFrame; unfilled: boolean; extras: FigureExtras; index: number }

  /**
   * One view at a fractional frame position (Requirement 49): the Interpolated_Pose from poseAt, the
   * Depth_Cue from computeDepthCueAt, and the facing as the lerp of the two neighbouring frames' facing
   * (49.9). Hip_Bounce comes from the interpolated hip. With `breakIndex` (the Hard_Cut view) nothing is
   * blended across the switch: the depth, facing and pose all stay on the frame before it (49.18).
   */
  function viewAt(
    key: ViewKey,
    frames: readonly PoseFrame[],
    sources: readonly FrameSource[],
    position: number,
    breakIndex?: number,
  ): ViewDraw {
    const last = frames.length - 1;
    const p = Math.min(Math.max(position, 0), last);
    const i0 = Math.min(Math.floor(p), last);
    const i1 = Math.min(i0 + 1, last);
    const t = p - i0;
    const { pose, unfilled } = poseAt(frames, sources, p, breakIndex);
    const single = t === 0 || i0 === i1 || (breakIndex !== undefined && i1 === breakIndex);
    const hipBounce = hipBounceOf(pose, medianHip[key]);
    const depth = computeDepthCueAt(frames, sources, single ? i0 : p, playback.playing ? lastCue.get(key) : undefined);
    lastCue.set(key, depth);
    const f0 = facingOf(key, frames, sources, i0);
    let facing = f0;
    if (!single) {
      const f1 = facingOf(key, frames, sources, i1);
      facing = { score: f0.score + (f1.score - f0.score) * t, away: t <= 0.5 ? f0.away : f1.away };
    }
    return { pose, unfilled, extras: { depth, hipBounce, facing }, index: Math.round(p) };
  }

  /** Blend_Weight at a fractional position: inside the window when the nearest frame is (24.7), else none. */
  function windowWeight(position: number, start: number, length: number): number | undefined {
    const near = Math.round(position);
    if (near < start || near >= start + length) return undefined;
    return easeInOut(Math.min(1, Math.max(0, (position - start) / length)));
  }

  // Draw budget (49.15, 49.16) and the integer frame the non-blend views last drew while degraded.
  const budget = new DrawBudget();
  let lastIntPos = -1;
  // Record window of the share panel, painted on the scrub bar next to the transition band (45.3).
  let recordWin: RecordWindow | null = null;
  // Figure_Style_Toggle (24.4, 43.4, 43.5): the Skeleton figure is the default; Skeleton, Frankenstein, Stick figure, then Skeleton.
  let figureStyle: FigureStyle = 'skeleton';
  // View switch: 'Clips and blend' (A, B, Blend) or 'Compare cuts' (Hard cut, Plain interpolation, Beat-aware blend).
  let compareMode = false;
  function drawInStyle(ctx: CanvasRenderingContext2D, pose: PoseFrame, area: DrawingArea, scale: number, unfilled: boolean, label: string, extras: FigureExtras, blendWeight?: number): void {
    if (figureStyle === 'skeleton') drawSkeletonFigure(ctx, pose, area, scale, unfilled, followCamera, blendWeight, label, extras);
    else if (figureStyle === 'frankenstein') drawFrankensteinFigure(ctx, pose, area, scale, unfilled, followCamera, blendWeight, label, extras);
    else drawStickFigure(ctx, pose, area, scale, unfilled, followCamera, label, extras);
  }
  let compareViews: ComparisonViews | null = null;
  let compareUserCut = false;
  // True while the Recorder runs (33.9): the controls that change the cut are disabled.
  let recording = false;

  /** Largest drawn size per view: fits three views in the row and one viewport height, within the fixed caps. */
  function viewLimits(): { w: number; h: number } {
    const vh = typeof window.innerHeight === 'number' && window.innerHeight > 0 ? window.innerHeight : Infinity;
    const rowW = root.clientWidth > 0 ? root.clientWidth : Infinity;
    const h = Math.min(MAX_VIEW_H, Math.max(MIN_VIEW_H, vh - VIEW_CHROME_H));
    const w = Math.min(MAX_VIEW_W, Math.max(120, (rowW - 2 * VIEW_GAP) / 3 - VIEW_CHROME_W));
    return { w, h };
  }

  function sizeCanvases(): void {
    const s = getSizes();
    const lim = viewLimits();
    const fallback = { widthPx: lim.w, heightPx: lim.h };
    areaA = s.a ? drawingAreaFor(s.a.width, s.a.height, lim.w, lim.h) : fallback;
    areaB = s.b ? drawingAreaFor(s.b.width, s.b.height, lim.w, lim.h) : fallback;
    for (const [cv, area] of [[cvA, areaA], [cvB, compareMode ? areaA : areaB], [cvBlend, areaA]] as const) {
      // CSS size equals the Drawing_Area; backing store is scaled by devicePixelRatio.
      const cssW = Math.max(1, Math.round(area.widthPx));
      const cssH = Math.max(1, Math.round(area.heightPx));
      cv.style.width = `${cssW}px`;
      cv.style.height = `${cssH}px`;
      cv.width = Math.round(cssW * dpr());
      cv.height = Math.round(cssH * dpr());
    }
  }

  function referenceBoneLengths(): BoneLengths {
    if (blender) {
      const out: BoneLengths = {};
      for (const bone of SKELETON_BONES) out[boneKey(bone)] = blender.referenceLength(bone);
      return out;
    }
    return medianBoneLengths(origA ?? clipA!);
  }

  function timelineLength(s: TransitionSettings): number {
    return s.transitionStart + (clipB!.frames.length - s.bStart);
  }

  /** Builds the three comparison views from the loaded pair and the tempo state (Requirement 26). */
  function buildCompare(): void {
    compareViews = null;
    compareUserCut = false;
    const note = q('compare-note');
    note.textContent = '';
    if (!origA || !origB || !clipA || !clipB || !settings) return;
    try {
      const model = buildTempoPanelModel(tempoInput());
      let v = buildComparisonFromTempo(origA, origB, { a: model.a.view, b: model.b.view, working: model.pair.working });
      if (v && settingsEdited) {
        // The user edited the cut: the beat-aware view uses it (on the scaled Clips it was made for).
        v = buildComparisonViews(origA, origB, v.cuts.hardCut, v.beatTermActive ? settings : null, { a: clipA, b: clipB, cut: settings });
        compareUserCut = true;
      }
      compareViews = v;
      if (!v) note.textContent = 'No comparison is available: a clip is too short for a transition.';
    } catch (e) {
      note.textContent = errorText(e);
    }
  }

  function updateViewLabels(): void {
    let names: readonly string[] = ['Clip A', 'Clip B', 'Blend'];
    if (compareMode) {
      const v = compareViews;
      let third = v ? v.labels[2] : BEAT_AWARE_LABEL;
      if (v && compareUserCut) third = v.beatTermActive ? `${BEAT_AWARE_LABEL} (your cut)` : BEAT_AWARE_NO_BEAT_LABEL.replace('current cut', 'your cut');
      names = [HARD_CUT_LABEL, PLAIN_INTERPOLATION_LABEL, third];
    }
    q('lbl-a').textContent = names[0];
    q('lbl-b').textContent = names[1];
    q('lbl-blend').textContent = names[2];
    q('scrub-legend').textContent = compareMode
      ? 'Compare cuts: each view blends at a different spot, so the slider shows no blue band'
      : 'The blue band on the slider is where Clip A blends into Clip B';
    q('scrub-legend').classList.toggle('compare', compareMode);
  }

  function setCompareMode(on: boolean): void {
    if (on === compareMode) return;
    compareMode = on;
    q('btn-view-clips').setAttribute('aria-pressed', String(!on));
    q('btn-view-compare').setAttribute('aria-pressed', String(on));
    if (!clipA) { updateViewLabels(); return; }
    sizeCanvases();
    rebuild();
  }

  function rebuild(): void {
    if (!clipA || !clipB || !settings) return;
    const s = settings;
    const errEl = q('blend-error');
    errEl.textContent = '';
    try {
      // Reference_Lengths come from the original, unscaled Clip A (design "Blender").
      blender = new Blender(clipA, clipB, s, { referenceClip: origA ?? clipA });
    } catch (e) {
      blender = null;
      errEl.textContent = errorText(e);
    }
    const blendLen = blender ? timelineLength(s) : clipA.frames.length;
    if (compareMode) buildCompare();
    const len = compareMode ? (compareViews ? comparisonLength(compareViews) : 0) : blendLen;
    updateViewLabels();
    playback = setLength(playback, len);
    if (!playback.playing) audioPanel.pause();
    scrubEl.max = String(Math.max(len - 1, 0));
    scrubEl.value = String(playback.frame);
    // Compare mode: the three views have different windows, so no single band is drawn.
    paintScrub();
    scaleA = viewScale(referenceBoneLengths(), areaA);
    scaleB = viewScale(medianBoneLengths(clipB), areaB);
    updateDepthInputs(s);
    for (const k of Object.keys(inputs) as SettingControl[]) inputs[k].value = String(s[k]);
    q('settings-readout').textContent =
      `Current: Transition_Start ${fmt(s.transitionStart)}, Transition_Length ${fmt(s.transitionLength)}, B_Start ${fmt(s.bStart)}. Output timeline ${blendLen} frames.`;
    q('boundary-warnings').innerHTML = '';
    for (const w of unfilledBoundaryWarnings(s, clipA, clipB)) {
      const d = document.createElement('div');
      d.textContent = w;
      q('boundary-warnings').appendChild(d);
    }
    dirty = true;
    audioPanel.refresh();
    sharePanel.refresh();
  }

  /** Scrub bar: the record window band (a layer along the bottom) over the transition band (45.3, 7.8). */
  function paintScrub(): void {
    if (compareMode || !settings) { scrubEl.style.background = ''; return; }
    const len = playback.length;
    const layers: string[] = [];
    if (recordWin && len > 0) layers.push(recordWindowGradient(recordWin, len / PLAYBACK_FPS));
    layers.push(transitionWindowGradient(settings, len, '#3a414a', '#65a6ff'));
    scrubEl.style.background = layers.join(', ');
  }

  /** Recomputes the Median_Hip_Y of every view and the blend frames the depth window reads (43.13). */
  function updateDepthInputs(s: TransitionSettings): void {
    lastCue.clear();
    facingMemo.clear();
    blendFrames = null;
    blendSourcesCache = [];
    if (!clipA || !clipB) return;
    medianHip.a = medianHipY(clipA.frames, clipA.sources);
    medianHip.b = medianHipY(clipB.frames, clipB.sources);
    if (blender) {
      try {
        blendFrames = blender.blendClip();
        const end = s.transitionStart + s.transitionLength;
        blendSourcesCache = blendFrames.map((_, i) => {
          const aUnf = i < end && clipA!.sources[Math.min(i, clipA!.frames.length - 1)] === 'unfilled';
          const bUnf = i >= s.transitionStart && clipB!.sources[viewFrameIndexB(i, clipB!, s)] === 'unfilled';
          return aUnf || bUnf ? 'unfilled' : 'detected';
        });
        medianHip.blend = medianHipY(blendFrames, blendSourcesCache);
      } catch {
        blendFrames = null; // the draw call reports the Blender error
      }
    }
    const v = compareMode ? compareViews : null;
    if (v) {
      medianHip.hard = medianHipY(v.hardCut, v.hardCutSources);
      medianHip.plain = medianHipY(v.plainInterpolation.frames, v.plainInterpolation.sources);
      medianHip.beat = medianHipY(v.beatAwareBlend.frames, v.beatAwareBlend.sources);
    }
  }

  function drawCompare(position: number, shown: number, force: boolean): void {
    const ctxs = [cvA, cvB, cvBlend].map((c) => c.getContext('2d')!);
    for (const c of ctxs) c.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    const v = compareViews;
    if (!v) {
      for (const c of ctxs) c.clearRect(0, 0, areaA.widthPx, areaA.heightPx);
    } else {
      const degraded = budget.degraded;
      const intPos = Math.floor(position + 1e-6);
      const redrawOthers = !degraded || force || intPos !== lastIntPos;
      const pos = degraded ? intPos : position;
      const one = (
        ctx: CanvasRenderingContext2D,
        key: ViewKey,
        frames: readonly PoseFrame[],
        sources: readonly FrameSource[],
        at: number,
        name: string,
        cut: TransitionSettings | null,
        breakIndex?: number,
      ): void => {
        const vd = viewAt(key, frames, sources, at, breakIndex);
        const w = cut ? windowWeight(at, cut.transitionStart, cut.transitionLength) : undefined;
        drawInStyle(ctx, vd.pose, areaA, scaleA, vd.unfilled, `${name} frame ${vd.index}`, vd.extras, w);
      };
      if (redrawOthers) {
        // The Hard_Cut view holds the last Clip A frame until the switch; it is never blended across it.
        one(ctxs[0], 'hard', v.hardCut, v.hardCutSources, pos, HARD_CUT_LABEL, null, v.cuts.hardCut.transitionStart);
        one(ctxs[1], 'plain', v.plainInterpolation.frames, v.plainInterpolation.sources, pos, 'Plain', v.cuts.plainInterpolation);
        lastIntPos = intPos;
      }
      one(ctxs[2], 'beat', v.beatAwareBlend.frames, v.beatAwareBlend.sources, position, 'Beat-aware', v.cuts.beatAwareBlend);
    }
    q('frame-readout').textContent = ` frame ${shown} / ${Math.max(playback.length - 1, 0)} ${playback.playing ? '(playing)' : '(paused)'}`;
    scrubEl.value = String(shown);
  }

  /** Draws every view at the playback position. `force` redraws the views that degraded mode would skip. */
  function draw(force = true): void {
    if (!clipA || !clipB || !settings) return;
    const position = playbackPosition(playback);
    const shown = nearestFrame(playback);
    if (compareMode) { drawCompare(position, shown, force); return; }
    const degraded = budget.degraded;
    const intPos = Math.floor(position + 1e-6);
    const redrawOthers = !degraded || force || intPos !== lastIntPos;
    const pos = degraded ? intPos : position;
    const ctxA = cvA.getContext('2d')!;
    const ctxB = cvB.getContext('2d')!;
    const ctxBl = cvBlend.getContext('2d')!;
    for (const c of [ctxA, ctxB, ctxBl]) c.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    if (redrawOthers) {
      const va = viewAt('a', clipA.frames, clipA.sources, viewPositionA(pos, clipA));
      drawInStyle(ctxA, va.pose, areaA, scaleA, va.unfilled, `A frame ${va.index}`, va.extras);
      const vb = viewAt('b', clipB.frames, clipB.sources, viewPositionB(pos, clipB, settings));
      drawInStyle(ctxB, vb.pose, areaB, scaleB, vb.unfilled, `B frame ${vb.index}`, vb.extras);
      lastIntPos = intPos;
    }
    if (blender && blendFrames) {
      const vd = viewAt('blend', blendFrames, blendSourcesCache, position);
      const w = windowWeight(position, settings.transitionStart, settings.transitionLength);
      drawInStyle(ctxBl, vd.pose, areaA, scaleA, vd.unfilled, `Blend frame ${vd.index}`, vd.extras, w);
    } else if (blender) {
      // The depth window could not read the blend frames: draw the nearest frame so the Blender error shows.
      try {
        const frame = blender.blendFrame(shown);
        drawInStyle(ctxBl, frame, areaA, scaleA, false, `Blend frame ${shown}`, { hipBounce: hipBounceOf(frame, medianHip.blend) });
      } catch (e) {
        q('blend-error').textContent = errorText(e);
      }
    } else {
      ctxBl.clearRect(0, 0, areaA.widthPx, areaA.heightPx);
    }
    q('frame-readout').textContent = ` frame ${shown} / ${Math.max(playback.length - 1, 0)} ${playback.playing ? '(playing)' : '(paused)'}`;
    scrubEl.value = String(shown);
  }

  function updateBudgetNote(): void {
    q('draw-budget-note').textContent = budget.degraded
      ? 'Drawing is slow on this device, so the views other than the blend view update 30 times a second. The blend view stays smooth.'
      : '';
  }

  let lastShareRefresh = 0;

  /** One animation step: advance the playback, then draw. Called every refresh, and by a timer while recording. */
  function step(t: number): void {
    const dt = lastT ? t - lastT : 0;
    lastT = t;
    const before = playback;
    // While sound plays, the audio clock drives the position (picture follows sound, 49.13). Otherwise wall clock.
    const clock = playback.playing ? audioPanel.clockSeconds() : null;
    playback = clock !== null ? followClock(playback, clock) : advance(playback, dt);
    if (before.playing && !playback.playing) audioPanel.pause(); // reached the end
    if (playback !== before || dirty) {
      const force = dirty;
      dirty = false;
      const t0 = performance.now();
      draw(force);
      if (before.playing) {
        const was = budget.degraded;
        budget.record(performance.now() - t0);
        if (budget.degraded !== was) updateBudgetNote();
      }
    }
    // The from-here record window follows the playback position (46.3): refresh the share panel a few times a second.
    if (playback.playing && !recording && t - lastShareRefresh > 200) {
      lastShareRefresh = t;
      sharePanel.refresh();
    }
  }

  function tick(t: number): void {
    rafId = requestAnimationFrame(tick);
    step(t);
  }

  function applyControl(control: SettingControl): void {
    if (recording || !clipA || !clipB || !settings) return;
    const r = applySetting(settings, control, inputs[control].valueAsNumber, clipA, clipB);
    settings = r.settings;
    settingsEdited = true;
    q('clamp-message').textContent = r.message ?? '';
    rebuild();
  }

  // ---- Tempo (stage M1) ----
  const tempoStates = new WeakMap<Clip, ClipTempo>();
  const motionRuns = new WeakSet<Clip>();

  const tempoOf = (c: Clip): ClipTempo => {
    let t = tempoStates.get(c);
    if (!t) { t = freshClipTempo(); tempoStates.set(c, t); }
    return t;
  };

  function tempoInput(): TempoPanelInput {
    return {
      a: origA ? tempoOf(origA) : null,
      b: origB ? tempoOf(origB) : null,
      override,
      hasAudioA: hasAudio.A,
      hasAudioB: hasAudio.B,
      ...(origA ? { durationA: (origA.frames.length - 1) / FRAME_RATE } : {}),
      ...(origB ? { durationB: (origB.frames.length - 1) / FRAME_RATE } : {}),
    };
  }

  /** Beats of both Clips in the frames of the scaled Clips, or null when a Clip has no Tempo_Source. */
  function beatInputs(): BeatInputs | null {
    if (!origA || !origB) return null;
    const model = buildTempoPanelModel(tempoInput());
    return buildBeatInputs(model.a.view, model.b.view, model.pair.working, curScaleA, curScaleB);
  }

  function reportLine(label: string, r: CutReport): string {
    const ms = (v: number): string => (Number.isFinite(v) ? `${v.toFixed(0)} ms` : 'n/a');
    return `${label}: pose match ${r.poseTerms.toFixed(3)}, beat match ${r.beatPhaseTerm.toFixed(3)} (lower is better), ` +
      `nearest beat is ${ms(r.nearestBeatMsA)} away in Clip A and ${ms(r.nearestBeatMsB)} away in Clip B`;
  }

  function showCutInfo(): void {
    const r = lastBeat;
    const info = q('cut-info');
    info.textContent = '';
    if (r && r.currentReport && r.beatAwareReport) {
      info.textContent = `${reportLine('Plain cut', r.currentReport)}\n${reportLine('Beat-aware cut', r.beatAwareReport)}`;
    }
    q('cut-message').textContent = !r || !r.beatTermActive ? (r ? NO_BEAT_MESSAGE : '') : (r.message ?? '');
  }

  function chosenCut(r: BeatAwareResult): TransitionSettings | null {
    return cutStyle === 'beat' ? r.beatAwareCut : r.currentCut;
  }

  /**
   * Runs the cut search and, unless the user edited the cut, adopts the proposal.
   * `useBeats` false searches the Current_Cut only (used right after a Speed_Scale change,
   * before the debounced beat-aware search runs).
   */
  function proposeCut(useBeats: boolean): void {
    if (!clipA || !clipB) return;
    const beats = useBeats ? beatInputs() : null;
    const res = findBeatAwareCut(clipA, clipB, {
      beatsA: beats?.beatsA ?? null,
      beatsB: beats?.beatsB ?? null,
      intervalFrames: beats?.intervalFrames ?? 0,
      beatAware: cutStyle === 'beat',
    });
    lastBeat = res;
    proposed = chosenCut(res);
    const len = Math.min(DEFAULT_TRANSITION_LENGTH, MAX_TRANSITION_LENGTH, clipA.frames.length, clipB.frames.length);
    defaults = { transitionStart: 0, transitionLength: len, bStart: 0 };
    if (!settingsEdited) settings = restoreProposed(proposed ?? defaults);
    showProposed();
    (q('btn-restore') as HTMLButtonElement).disabled = recording || res.currentCut === null;
    showCutInfo();
  }

  function cancelCutTimer(): void {
    if (cutTimer !== null) clearTimeout(cutTimer);
    cutTimer = null;
  }

  /** Debounced (100 ms) beat-aware search after a tempo, Working_BPM, override or Beat_Offset change. */
  function scheduleCut(): void {
    if (!clipA || !clipB) return;
    cancelCutTimer();
    q('cut-status').textContent = 'Updating the cut...';
    cutTimer = setTimeout(() => {
      cutTimer = null;
      q('cut-status').textContent = '';
      if (!clipA || !clipB) return;
      const before = settings;
      proposeCut(true);
      q('bar-cut-message').textContent = '';
      if (settings !== before) {
        q('clamp-message').textContent = '';
        rebuild();
      } else if (compareMode) {
        rebuild(); // the beat grid can change the third view even when the cut did not
      }
    }, CUT_DEBOUNCE_MS);
  }

  function onCutStyleChange(): void {
    cutStyle = q<HTMLSelectElement>('sel-cut-style').value === 'current' ? 'current' : 'beat';
    if (!lastBeat) return;
    proposed = chosenCut(lastBeat);
    settingsEdited = false;
    settings = restoreProposed(proposed ?? defaults!);
    q('clamp-message').textContent = '';
    showProposed();
    rebuild();
  }

  function showProposed(): void {
    q('proposed').textContent = proposed
      ? `Suggested cut: Clip A blends out at ${fmt(proposed.transitionStart)}, the blend lasts ${fmt(proposed.transitionLength)}, and Clip B picks up at ${fmt(proposed.bStart)}.`
      : 'No valid transition found. Manual controls remain available.';
  }

  function onBarBoundaryCut(): void {
    if (!clipA || !clipB || !settings) return;
    const beats = beatInputs();
    const r = findBarBoundaryCut(clipA, clipB, beats?.beatsA ?? null, beats?.beatsB ?? null, settings);
    q('bar-cut-message').textContent = r.message ?? '';
    if (!r.found || !r.cut) return;
    settings = restoreProposed(r.cut);
    // Treated like a user choice: a later tempo change re-maps it instead of replacing it.
    settingsEdited = true;
    q('clamp-message').textContent = '';
    rebuild();
  }

  /** Renders the panel, then rebuilds the blend only when a Speed_Scale changed. */
  function applyTempo(): void {
    if (!origA || !origB) return;
    const input = tempoInput();
    tempoPanel.update(input);
    const model = buildTempoPanelModel(input);
    const w = model.pair.working;
    scheduleCut();
    if (w.scaleA === curScaleA && w.scaleB === curScaleB) { audioPanel.refresh(); return; }

    const oldA = curScaleA;
    const oldB = curScaleB;
    curScaleA = w.scaleA;
    curScaleB = w.scaleB;
    clipA = scaleClip(origA, curScaleA);
    clipB = scaleClip(origB, curScaleB);
    if (settingsEdited && settings) {
      settings = remapSettingsByScale(settings, oldA, curScaleA, oldB, curScaleB, clipA, clipB);
      q('tempo-note').textContent = 'The speed of a clip changed, so your hand-edited cut was re-mapped to the same moments in the clips.';
    } else {
      q('tempo-note').textContent = '';
      proposeCut(false);
    }
    q('clamp-message').textContent = '';
    rebuild();
  }

  function startMotionEstimate(c: Clip): void {
    if (motionRuns.has(c)) return;
    motionRuns.add(c);
    // estimateMotionTempo yields to the event loop, so input stays responsive (12.9).
    void estimateMotionTempo(c)
      .catch(() => null)
      .then((est) => {
        tempoStates.set(c, { ...tempoOf(c), motion: est });
        if (c === origA || c === origB) applyTempo();
      });
  }

  function showAudioMessages(): void {
    const text = [audioMessages.A, audioMessages.B].filter((m): m is string => m !== null).join(' ');
    if (text) tempoPanel.showMessage(text);
    else tempoPanel.dismissMessage();
  }

  /**
   * Decodes a video's own audio track (`separate` false) or a separate audio file (`separate` true),
   * runs the beat detector and stores the estimate in ClipTempo.audio. Everything stays local:
   * the File is read with arrayBuffer() and the samples go to a Web Worker, never to the network.
   */
  async function analyseAudio(id: ClipId, file: File, separate: boolean): Promise<void> {
    const generation = ++audioGeneration[id];
    const c = id === 'A' ? origA : origB;
    if (!c) return;
    const token = showToken;
    const label = `Clip ${id}`;
    audioMessages[id] = null;
    if (!audio.audioSupported()) {
      audioMessages[id] = `Audio analysis is not available in this browser, so ${label} stays on the motion estimate.`;
      showAudioMessages();
      return;
    }
    showAudioMessages();
    const detector = audio.createDetector();
    let outcome: AudioOutcome;
    try {
      outcome = await (separate ? audio.detectSeparateAudioFile : audio.decodeClipAudio)(file, label, { detector, ...(separate ? {} : { offsetSeconds: audioOffsets[id] }) });
    } catch (e) {
      outcome = {
        status: 'failed',
        kind: 'decode-failed',
        message: `Audio analysis failed for ${label} (file "${file.name}"): ${e instanceof Error ? e.message : String(e)}. ${label} stays on the motion estimate.`,
        offerSeparateFile: !separate,
      };
    } finally {
      detector.dispose?.();
    }
    // A newer request for this slot owns the messages, hasAudio and tempo; a stale one changes nothing.
    if (generation !== audioGeneration[id]) return;
    if (token !== showToken || c !== (id === 'A' ? origA : origB)) return;
    if (outcome.status === 'failed') {
      // The separate-audio-file input is shown by the panel while the Clip has no audio estimate (15.1).
      audioMessages[id] = outcome.message;
      showAudioMessages();
      return;
    }
    hasAudio[id] = true;
    tempoStates.set(c, { ...tempoOf(c), audio: outcome.estimate });
    showAudioMessages();
    applyTempo();
  }
  const tempoPanel: TempoPanel = mountTempoPanel(q('tempo-root'), {
    // A dismissed message must not come back when the other slot later fails.
    onMessageDismissed(): void {
      audioMessages.A = audioMessages.B = null;
    },
    onClipTempoChange(id: ClipId, next: ClipTempo): void {
      const c = id === 'A' ? origA : origB;
      if (!c) return;
      tempoStates.set(c, next);
      applyTempo();
    },
    onOverrideChange(next: number | null): void {
      override = next;
      applyTempo();
    },
    onBarBoundaryCut,
    onAudioFile(id: ClipId, file: File): void {
      void analyseAudio(id, file, true);
    },
  });

  // ---- Audio (stage M3) ----
  /** Accent_Points of a Clip on the Output_Timeline in seconds (Speed_Scale and Beat_Offset applied). */
  function accentSeconds(id: ClipId): number[] {
    const c = id === 'A' ? origA : origB;
    const s = settings;
    if (!c || !s) return [];
    const ct = tempoOf(c);
    const est = selectTempoSource(ct, hasAudio[id]).estimate ?? ct.motion ?? ct.audio;
    const shifted = (est?.accentPoints ?? []).map((t) => t + ct.beatOffsetMs / 1000);
    const frames = toOutputFrames(shifted, id === 'A' ? curScaleA : curScaleB);
    return frames.map((f) => (id === 'A' ? f : s.transitionStart + f - s.bStart) / PLAYBACK_FPS);
  }

  /** Everything the audio players need, on the Output_Timeline. Null while no pair is loaded. */
  function audioPlan(): AudioPlan | null {
    if (!origA || !origB || !clipA || !clipB || !settings) return null;
    const s = settings;
    const w = buildTempoPanelModel(tempoInput()).pair.working;
    const beats = beatInputs();
    return {
      workingBpm: w.bpm,
      tempo: { scaleA: w.scaleA, scaleB: w.scaleB, warning: w.warning },
      beatsA: beats ? beats.beatsA.beatFrames.map((f) => f / PLAYBACK_FPS) : [],
      beatsB: beats ? beats.beatsB.beatFrames.map((f) => (s.transitionStart + f - s.bStart) / PLAYBACK_FPS) : [],
      accentPoints: { a: accentSeconds('A'), b: accentSeconds('B') },
      window: {
        startSeconds: s.transitionStart / PLAYBACK_FPS,
        endSeconds: (s.transitionStart + s.transitionLength) / PLAYBACK_FPS,
      },
      bStartSeconds: s.bStart / PLAYBACK_FPS,
      totalSeconds: playback.length / PLAYBACK_FPS,
    };
  }

  const audioPanel: AudioPanel = mountAudioPanel(q('audio-panel'), {
    plan: audioPlan,
    compare: () => compareMode,
    frameSeconds: () => playback.frame / PLAYBACK_FPS,
    onChange: () => sharePanel.refresh(),
  });

  // ---- Share (stage M4) ----
  /** Disables the controls that change the cut, the format picker (in the panel) and playback while recording (33.9). */
  function lockControls(locked: boolean): void {
    recording = locked;
    for (const k of Object.keys(inputs) as SettingControl[]) inputs[k].disabled = locked;
    q<HTMLSelectElement>('sel-cut-style').disabled = locked;
    q<HTMLButtonElement>('btn-restore').disabled = locked || !lastBeat || lastBeat.currentCut === null;
    tempoPanel.setDisabled(locked);
    for (const id of ['btn-play', 'btn-pause', 'btn-view-clips', 'btn-view-compare']) q<HTMLButtonElement>(id).disabled = locked;
    scrubEl.disabled = locked;
    setRecordTimer(locked);
  }

  // While recording, requestAnimationFrame can be throttled (a hidden or busy tab). A timer then keeps the
  // blend canvas drawing, so the captured stream never goes empty.
  let recordTimer: ReturnType<typeof setInterval> | null = null;
  const RECORD_TIMER_MS = 33;
  function setRecordTimer(on: boolean): void {
    if (on && recordTimer === null) {
      recordTimer = setInterval(() => {
        const now = performance.now();
        if (now - lastT > RECORD_TIMER_MS * 1.5) step(now); // rAF is late: draw from the timer
      }, RECORD_TIMER_MS);
      (recordTimer as unknown as { unref?: () => void }).unref?.();
    } else if (!on && recordTimer !== null) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
  }

  /** Seeks to the window start and plays with sound (45.5, 46.5). Runs inside the Record click. */
  function restartForRecording(startSeconds: number): void {
    audioPanel.pause();
    playback = play(scrub(playback, Math.round(startSeconds * PLAYBACK_FPS)));
    dirty = true;
    audioPanel.play(playback.frame / PLAYBACK_FPS);
  }

  const sharePanel: SharePanel = mountSharePanel(q('share-panel'), {
    canvas: cvBlend,
    outputLengthSeconds: () => playback.length / PLAYBACK_FPS,
    blocker: () =>
      !clipA || !blender || playback.length <= 0
        ? 'There is nothing to record: the blend has an error or no pair is loaded.'
        : audioPanel.recordingBlocker(),
    openAudioTap: () => audioPanel.openRecordingTap(),
    audioClockMs: () => audioPanel.contextTimeMs(),
    restartPlayback: restartForRecording,
    lockControls,
    transitionStartSeconds: () => (settings ? settings.transitionStart / PLAYBACK_FPS : 0),
    transitionEndSeconds: () => (settings ? (settings.transitionStart + settings.transitionLength) / PLAYBACK_FPS : 0),
    positionSeconds: () => nearestFrame(playback) / PLAYBACK_FPS,
    onWindowChange(w: RecordWindow | null): void {
      const same = w === recordWin || (w !== null && recordWin !== null && w.startSeconds === recordWin.startSeconds && w.endSeconds === recordWin.endSeconds);
      recordWin = w;
      if (!same) paintScrub();
    },
  }, { optionsRoot: q('share-options') });

  // Play runs inside the click (or Space key) handler, so the AudioContext is created or resumed in a user gesture.
  function doPlay(): void {
    const was = playback.playing;
    playback = play(playback);
    dirty = true;
    if (playback.playing && !was) audioPanel.play(playback.frame / PLAYBACK_FPS);
  }

  function doPause(): void {
    playback = pause(playback);
    dirty = true;
    audioPanel.pause();
  }
  (Object.keys(inputs) as SettingControl[]).forEach((k) =>
    inputs[k].addEventListener('change', () => applyControl(k)),
  );
  q<HTMLInputElement>('chk-follow').addEventListener('change', (e) => {
    followCamera = (e.target as HTMLInputElement).checked;
    dirty = true;
  });
  // Figure_Style_Toggle: redraws all views at the current frame; playback state is untouched.
  const figureBtn = q<HTMLButtonElement>('btn-figure');
  figureBtn.addEventListener('click', () => {
    figureStyle = nextFigureStyle(figureStyle);
    figureBtn.textContent = FIGURE_STYLE_LABEL[figureStyle];
    figureBtn.dataset.figureStyle = figureStyle;
    q('figure-note').hidden = figureStyle !== 'skeleton';
    dirty = true;
    draw();
  });
  // Space toggles play/pause. Keys meant for a control (text, number, select, range, button, checkbox) are left alone.
  const SPACE_IGNORED = /^(INPUT|SELECT|TEXTAREA|BUTTON|A)$/;
  function onKeyDown(e: KeyboardEvent): void {
    if (e.code !== 'Space' && e.key !== ' ') return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented || !clipA || recording) return;
    const t = e.target as HTMLElement | null;
    if (t && (SPACE_IGNORED.test(t.tagName ?? '') || t.isContentEditable)) return;
    e.preventDefault();
    if (playback.playing) doPause(); else doPlay();
  }
  if (typeof document.addEventListener === 'function') document.addEventListener('keydown', onKeyDown);
  // Keep the canvas size matched to the window.
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      if (!clipA) return;
      sizeCanvases();
      rebuild();
    });
  }
  q('btn-view-clips').addEventListener('click', () => setCompareMode(false));
  q('btn-view-compare').addEventListener('click', () => setCompareMode(true));
  q('btn-play').addEventListener('click', doPlay);
  q('btn-pause').addEventListener('click', doPause);
  scrubEl.addEventListener('input', () => {
    playback = scrub(playback, scrubEl.valueAsNumber);
    dirty = true;
    sharePanel.refresh(); // the from-here window starts at the scrubbed position
    if (playback.playing) audioPanel.seek(playback.frame / PLAYBACK_FPS);
    else audioPanel.pause(); // paused, or scrubbed to the end
  });
  q('sel-cut-style').addEventListener('change', onCutStyleChange);
  q('btn-restore').addEventListener('click', () => {
    // 22.4: the Beat_Aware_Cut when one exists, otherwise the Current_Cut.
    const aware = lastBeat?.beatTermActive ? lastBeat.beatAwareCut : null;
    const base = aware ?? lastBeat?.currentCut ?? proposed ?? defaults;
    if (!base) return;
    if (aware) {
      cutStyle = 'beat';
      q<HTMLSelectElement>('sel-cut-style').value = 'beat';
    }
    proposed = base;
    showProposed();
    settings = restoreProposed(base);
    settingsEdited = false;
    q('clamp-message').textContent = '';
    rebuild();
  });

  /**
   * The load pipeline. `carry` (a swap) keeps what is already known about each Clip: its audio flag and failure
   * message. The tempo estimates live in `tempoStates`, keyed by the Clip object, so they travel with the Clip.
   */
  function showPair(a: Clip, b: Clip, files?: ClipFiles, carry?: { hasAudio: Record<ClipId, boolean>; messages: Record<ClipId, string | null> }): void {
      showToken++;
      sharePanel.reset();
      hasAudio.A = carry?.hasAudio.A ?? false;
      hasAudio.B = carry?.hasAudio.B ?? false;
      audioMessages.A = carry?.messages.A ?? null;
      audioMessages.B = carry?.messages.B ?? null;
      cancelAnimationFrame(rafId);
      playback = pause(playback);
      audioPanel.pause();
      compareMode = false;
      compareViews = null;
      q('btn-view-clips').setAttribute('aria-pressed', 'true');
      q('btn-view-compare').setAttribute('aria-pressed', 'false');
      updateViewLabels();
      q('compare-note').textContent = '';
      audioPanel.reset({ isSamplePair: !files?.A && !files?.B });
      audioOffsets.A = files?.offsets?.A ?? 0;
      audioOffsets.B = files?.offsets?.B ?? 0;
      budget.reset();
      updateBudgetNote();
      lastIntPos = -1;
      origA = a;
      origB = b;
      clipA = a;
      clipB = b;
      curScaleA = 1;
      curScaleB = 1;
      if (!carry) override = null; // a swap keeps a Working_BPM the user set
      cancelCutTimer();
      cutStyle = BEAT_AWARE_DEFAULT ? 'beat' : 'current';
      q<HTMLSelectElement>('sel-cut-style').value = cutStyle;
      lastBeat = null;
      settingsEdited = false;
      q('cut-status').textContent = '';
      q('bar-cut-message').textContent = '';
      q('tempo-note').textContent = '';
      sizeCanvases();
      proposeCut(false);
      q('clamp-message').textContent = '';
      playback = createPlaybackState(0);
      root.style.display = '';
      rebuild();
      // Tempo: show the panel now, estimate in the background (no tempo keeps today's behaviour).
      tempoPanel.update(tempoInput());
      startMotionEstimate(a);
      startMotionEstimate(b);
      applyTempo();
      tempoPanel.dismissMessage();
      // Uploaded videos only: sample Clips have no File and no audio, so they stay on the motion estimate.
      audioPanel.setClipFile('A', files?.A ?? null, audioOffsets.A);
      audioPanel.setClipFile('B', files?.B ?? null, audioOffsets.B);
      if (files?.A && !hasAudio.A) void analyseAudio('A', files.A, false);
      if (files?.B && !hasAudio.B) void analyseAudio('B', files.B, false);
      lastT = 0;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tick);
  }

  return {
    show(a: Clip, b: Clip, files?: ClipFiles): void {
      showPair(a, b, files);
    },
    swap(files?: ClipFiles): void {
      if (!origA || !origB) return;
      showPair(origB, origA, files, {
        hasAudio: { A: hasAudio.B, B: hasAudio.A },
        messages: { A: audioMessages.B, B: audioMessages.A },
      });
    },
    revealViews(): void {
      const views = q('views');
      if (typeof views.scrollIntoView !== 'function') return;
      const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      views.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    },
    clear(): void {
      showToken++;
      sharePanel.reset();
      hasAudio.A = hasAudio.B = false;
      audioMessages.A = audioMessages.B = null;
      cancelAnimationFrame(rafId);
      setRecordTimer(false);
      cancelCutTimer();
      lastBeat = null;
      clipA = clipB = origA = origB = null;
      curScaleA = curScaleB = 1;
      override = null;
      settingsEdited = false;
      tempoPanel.update({ a: null, b: null, override: null, hasAudioA: false, hasAudioB: false });
      settings = proposed = defaults = null;
      blender = null;
      playback = createPlaybackState(0);
      audioPanel.reset({ isSamplePair: true });
      compareMode = false;
      compareViews = null;
      root.style.display = 'none';
    },
  };
}
