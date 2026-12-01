import { Blender, BlendError, FitConstraintError, TransitionLengthError } from '../blend/blender';
import { MAX_TRANSITION_LENGTH } from '../blend/constants';
import { SKELETON_BONES } from '../blend/skeleton';
import type { Clip, PoseFrame, TransitionSettings } from '../blend/types';
import { DEFAULT_TRANSITION_LENGTH, findCutPoint } from '../extract/cutPointSearch';
import {
  drawingAreaFor,
  drawStickFigure,
  transitionWindowGradient,
  viewScale,
} from './canvasView';
import {
  advance,
  createPlaybackState,
  pause,
  play,
  PLAYBACK_FPS,
  scrub,
  setLength,
  viewFrameIndexA,
  viewFrameIndexB,
  type PlaybackState,
} from './playback';
import { boneKey, medianBoneLengths, type BoneLengths, type DrawingArea } from './projection';
import {
  applySetting,
  restoreProposed,
  unfilledBoundaryWarnings,
  type SettingControl,
} from './transitionSettings';

export interface VideoSize { width: number; height: number }
export interface VideoSizes { a: VideoSize | null; b: VideoSize | null }

const MAX_VIEW_W = 450;
const MAX_VIEW_H = 640;

const MARKUP = `
<div class="views">
  <div class="view"><div class="view-label">Clip A</div><canvas id="cv-a"></canvas></div>
  <div class="view"><div class="view-label">Clip B</div><canvas id="cv-b"></canvas></div>
  <div class="view"><div class="view-label">Blend</div><canvas id="cv-blend"></canvas></div>
</div>
<section class="panel">
  <h2>Playback</h2>
  <label class="follow-camera"><input id="chk-follow" type="checkbox" checked /> Follow camera</label>
  <div class="playback-row">
    <button id="btn-play" type="button">Play</button>
    <button id="btn-pause" type="button">Pause</button>
    <span id="frame-readout"></span>
  </div>
  <input id="scrub" type="range" min="0" max="0" value="0" step="1" />
  <div class="scrub-legend">Blue band on the scrub bar marks the Transition_Window</div>
  <h2>Transition settings</h2>
  <div id="proposed" class="status"></div>
  <div id="transition-controls" class="settings-grid">
    <label>Transition_Start (frames) <input id="in-start" type="number" step="1" /></label>
    <label>Transition_Length (frames) <input id="in-length" type="number" step="1" /></label>
    <label>B_Start (frames) <input id="in-bstart" type="number" step="1" /></label>
    <button id="btn-restore" type="button">Restore proposed</button>
  </div>
  <div id="settings-readout" class="readout"></div>
  <div id="clamp-message" class="clamp"></div>
  <div id="blend-error" class="error" role="alert"></div>
  <div id="boundary-warnings"></div>
</section>
`;

function dpr(): number {
  return Math.max(1, window.devicePixelRatio || 1);
}

function fmt(frames: number): string {
  return `${(frames / PLAYBACK_FPS).toFixed(2)} s (${frames} frames)`;
}

function errorText(e: unknown): string {
  if (e instanceof BlendError || e instanceof FitConstraintError || e instanceof TransitionLengthError) {
    return `${e.name}: ${e.message}`;
  }
  return `Blend failed: ${e instanceof Error ? e.message : String(e)}`;
}

export interface BlendPage {
  show(clipA: Clip, clipB: Clip): void;
  clear(): void;
}

/** Builds the blend UI inside `root`. Task 7.2: Blender, transition controls, playback, three views. */
export function createBlendPage(root: HTMLElement, getSizes: () => VideoSizes): BlendPage {
  root.innerHTML = MARKUP;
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

  let clipA: Clip | null = null;
  let clipB: Clip | null = null;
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

  function sizeCanvases(): void {
    const s = getSizes();
    areaA = s.a ? drawingAreaFor(s.a.width, s.a.height, MAX_VIEW_W, MAX_VIEW_H) : { widthPx: MAX_VIEW_W, heightPx: MAX_VIEW_H };
    areaB = s.b ? drawingAreaFor(s.b.width, s.b.height, MAX_VIEW_W, MAX_VIEW_H) : { widthPx: MAX_VIEW_W, heightPx: MAX_VIEW_H };
    for (const [cv, area] of [[cvA, areaA], [cvB, areaB], [cvBlend, areaA]] as const) {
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
    return medianBoneLengths(clipA!);
  }

  function timelineLength(s: TransitionSettings): number {
    return s.transitionStart + (clipB!.frames.length - s.bStart);
  }

  function rebuild(): void {
    if (!clipA || !clipB || !settings) return;
    const s = settings;
    const errEl = q('blend-error');
    errEl.textContent = '';
    try {
      blender = new Blender(clipA, clipB, s);
    } catch (e) {
      blender = null;
      errEl.textContent = errorText(e);
    }
    const len = blender ? timelineLength(s) : clipA.frames.length;
    playback = setLength(playback, len);
    scrubEl.max = String(Math.max(len - 1, 0));
    scrubEl.value = String(playback.frame);
    scrubEl.style.background = transitionWindowGradient(s, len);
    scaleA = viewScale(referenceBoneLengths(), areaA);
    scaleB = viewScale(medianBoneLengths(clipB), areaB);
    for (const k of Object.keys(inputs) as SettingControl[]) inputs[k].value = String(s[k]);
    q('settings-readout').textContent =
      `Current: Transition_Start ${fmt(s.transitionStart)}, Transition_Length ${fmt(s.transitionLength)}, B_Start ${fmt(s.bStart)}. Output timeline ${len} frames.`;
    q('boundary-warnings').innerHTML = '';
    for (const w of unfilledBoundaryWarnings(s, clipA, clipB)) {
      const d = document.createElement('div');
      d.textContent = w;
      q('boundary-warnings').appendChild(d);
    }
    dirty = true;
  }

  function draw(): void {
    if (!clipA || !clipB || !settings) return;
    const i = playback.frame;
    const ia = viewFrameIndexA(i, clipA);
    const ib = viewFrameIndexB(i, clipB, settings);
    const ctxA = cvA.getContext('2d')!;
    const ctxB = cvB.getContext('2d')!;
    const ctxBl = cvBlend.getContext('2d')!;
    for (const c of [ctxA, ctxB, ctxBl]) c.setTransform(dpr(), 0, 0, dpr(), 0, 0);
    drawStickFigure(ctxA, clipA.frames[ia], areaA, scaleA, clipA.sources[ia] === 'unfilled', followCamera, `A frame ${ia}`);
    drawStickFigure(ctxB, clipB.frames[ib], areaB, scaleB, clipB.sources[ib] === 'unfilled', followCamera, `B frame ${ib}`);
    if (blender) {
      const { transitionStart: st, transitionLength: tl } = settings;
      let frame: PoseFrame | null = null;
      try {
        frame = blender.blendFrame(i);
      } catch (e) {
        q('blend-error').textContent = errorText(e);
      }
      if (frame) {
        const aUnf = i < st + tl && clipA.sources[Math.min(i, clipA.frames.length - 1)] === 'unfilled';
        const bUnf = i >= st && clipB.sources[ib] === 'unfilled';
        drawStickFigure(ctxBl, frame, areaA, scaleA, aUnf || bUnf, followCamera, `Blend frame ${i}`);
      }
    } else {
      ctxBl.clearRect(0, 0, areaA.widthPx, areaA.heightPx);
    }
    q('frame-readout').textContent = ` frame ${i} / ${Math.max(playback.length - 1, 0)} ${playback.playing ? '(playing)' : '(paused)'}`;
    scrubEl.value = String(i);
  }

  function tick(t: number): void {
    rafId = requestAnimationFrame(tick);
    const dt = lastT ? t - lastT : 0;
    lastT = t;
    const before = playback;
    playback = advance(playback, dt);
    if (playback !== before || dirty) {
      dirty = false;
      draw();
    }
  }

  function applyControl(control: SettingControl): void {
    if (!clipA || !clipB || !settings) return;
    const r = applySetting(settings, control, inputs[control].valueAsNumber, clipA, clipB);
    settings = r.settings;
    q('clamp-message').textContent = r.message ?? '';
    rebuild();
  }

  (Object.keys(inputs) as SettingControl[]).forEach((k) =>
    inputs[k].addEventListener('change', () => applyControl(k)),
  );
  q<HTMLInputElement>('chk-follow').addEventListener('change', (e) => {
    followCamera = (e.target as HTMLInputElement).checked;
    dirty = true;
  });
  q('btn-play').addEventListener('click', () => { playback = play(playback); dirty = true; });
  q('btn-pause').addEventListener('click', () => { playback = pause(playback); dirty = true; });
  scrubEl.addEventListener('input', () => { playback = scrub(playback, scrubEl.valueAsNumber); dirty = true; });
  q('btn-restore').addEventListener('click', () => {
    const base = proposed ?? defaults;
    if (!base) return;
    settings = restoreProposed(base);
    q('clamp-message').textContent = '';
    rebuild();
  });

  return {
    show(a: Clip, b: Clip): void {
      clipA = a;
      clipB = b;
      sizeCanvases();
      proposed = findCutPoint(a, b);
      const len = Math.min(DEFAULT_TRANSITION_LENGTH, MAX_TRANSITION_LENGTH, a.frames.length, b.frames.length);
      defaults = { transitionStart: 0, transitionLength: len, bStart: 0 };
      settings = restoreProposed(proposed ?? defaults);
      q('proposed').textContent = proposed
        ? `Proposed: Transition_Start ${fmt(proposed.transitionStart)}, Transition_Length ${fmt(proposed.transitionLength)}, B_Start ${fmt(proposed.bStart)}`
        : 'No valid transition found. Manual controls remain available.';
      (q('btn-restore') as HTMLButtonElement).disabled = proposed === null;
      q('clamp-message').textContent = '';
      playback = createPlaybackState(0);
      root.style.display = '';
      rebuild();
      lastT = 0;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tick);
    },
    clear(): void {
      cancelAnimationFrame(rafId);
      clipA = clipB = null;
      settings = proposed = defaults = null;
      blender = null;
      playback = createPlaybackState(0);
      root.style.display = 'none';
    },
  };
}
