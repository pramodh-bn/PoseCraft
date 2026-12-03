// Comparison view builder (stage M2, Requirement 26, Cut-3).
// Pure and deterministic: no DOM, no network. It builds the three frame sources (Hard_Cut,
// Plain_Interpolation, beat-aware blend) and the shared-timeline helpers. It adds no blend
// math: the two blends are calls to the existing Blender, and the cuts and scaled Clips come
// from cutPointSearch, beatPhase, timeScale and beatInputs.

import { Blender } from '../blend/blender';
import { scaleClip } from '../blend/timeScale';
import type { Clip, FrameSource, PoseFrame, TransitionSettings } from '../blend/types';
import { findBeatAwareCut } from '../extract/beatPhase';
import { findCutPoint } from '../extract/cutPointSearch';
import { buildBeatInputs } from '../tempo/beatInputs';
import type { ClipTempoView, WorkingTempo } from '../tempo/tempoTypes';
import { createPlaybackState, type PlaybackState } from './playback';

export const HARD_CUT_LABEL = 'Hard cut';
export const PLAIN_INTERPOLATION_LABEL = 'Plain interpolation';
export const BEAT_AWARE_LABEL = 'Beat-aware blend';
/** Label of the third view when no Tempo_Source applies (26.8). */
export const BEAT_AWARE_NO_BEAT_LABEL = 'Beat-aware blend (no beat term — current cut)';

export interface ComparisonViews {
  /** Clip A frames [0, transitionStart) then Clip B frames [bStart, end) of the Current_Cut, unscaled. No blending. */
  hardCut: PoseFrame[];
  /** How each Hard_Cut frame was obtained, parallel to `hardCut`. */
  hardCutSources: FrameSource[];
  /** Blender output on the unscaled Clips with the Current_Cut. */
  plainInterpolation: Clip;
  /** Blender output on the scaled Clips with the Beat_Aware_Cut (or the Current_Cut when there is no beat term). */
  beatAwareBlend: Clip;
  /** False when the third view uses the Current_Cut because no Tempo_Source applies (26.8). */
  beatTermActive: boolean;
  /** The Transition_Settings each blend view used. */
  cuts: { hardCut: TransitionSettings; plainInterpolation: TransitionSettings; beatAwareBlend: TransitionSettings };
  /** Display names of the three views, in order: Hard_Cut, Plain_Interpolation, beat-aware blend (26.2, 26.8). */
  labels: readonly [string, string, string];
}

/** Which source a blended output frame comes from, for the "unfilled" marker (same rule as the blend page). */
function blendSources(clipA: Clip, clipB: Clip, s: TransitionSettings, length: number): FrameSource[] {
  const out: FrameSource[] = [];
  const windowEnd = s.transitionStart + s.transitionLength;
  for (let i = 0; i < length; i++) {
    const a: FrameSource = clipA.sources[Math.min(i, clipA.frames.length - 1)];
    const b: FrameSource = clipB.sources[Math.min(Math.max(s.bStart + i - s.transitionStart, 0), clipB.frames.length - 1)];
    if (i < s.transitionStart) out.push(a);
    else if (i >= windowEnd) out.push(b);
    else if (a === 'unfilled' || b === 'unfilled') out.push('unfilled');
    else out.push(a === 'detected' && b === 'detected' ? 'detected' : 'interpolated');
  }
  return out;
}

function runBlender(clipA: Clip, clipB: Clip, cut: TransitionSettings, referenceClip: Clip): Clip {
  const frames = new Blender(clipA, clipB, cut, { referenceClip }).blendClip();
  return { frames, sources: blendSources(clipA, clipB, cut, frames.length) };
}

/**
 * Builds the three views (design signature).
 * - `clipA`, `clipB`: the Clips as loaded (Speed_Scale 1). Hard_Cut and Plain_Interpolation use them with `currentCut`.
 * - `beatAwareCut`: the Beat_Aware_Cut on the scaled Clips, or null when no Tempo_Source applies (26.8).
 * - `scaled`: the scaled Clips and the Current_Cut found on them. Null means the third view uses the unscaled Clips.
 * The third view uses `beatAwareCut`, else `scaled.cut`, else `currentCut`. Reference_Lengths always come from the
 * unscaled Clip A, as on the blend page.
 */
export function buildComparisonViews(
  clipA: Clip,
  clipB: Clip,
  currentCut: TransitionSettings,
  beatAwareCut: TransitionSettings | null,
  scaled: { a: Clip; b: Clip; cut: TransitionSettings } | null,
): ComparisonViews {
  const hardFrames: PoseFrame[] = [
    ...clipA.frames.slice(0, currentCut.transitionStart),
    ...clipB.frames.slice(currentCut.bStart),
  ];
  const hardSources: FrameSource[] = [
    ...clipA.sources.slice(0, currentCut.transitionStart),
    ...clipB.sources.slice(currentCut.bStart),
  ];

  const plainInterpolation = runBlender(clipA, clipB, currentCut, clipA);

  const thirdA = scaled ? scaled.a : clipA;
  const thirdB = scaled ? scaled.b : clipB;
  const thirdCut = beatAwareCut ?? (scaled ? scaled.cut : currentCut);
  const beatAwareBlend = runBlender(thirdA, thirdB, thirdCut, clipA);

  const beatTermActive = beatAwareCut !== null;
  return {
    hardCut: hardFrames,
    hardCutSources: hardSources,
    plainInterpolation,
    beatAwareBlend,
    beatTermActive,
    cuts: { hardCut: currentCut, plainInterpolation: currentCut, beatAwareBlend: thirdCut },
    labels: [HARD_CUT_LABEL, PLAIN_INTERPOLATION_LABEL, beatTermActive ? BEAT_AWARE_LABEL : BEAT_AWARE_NO_BEAT_LABEL],
  };
}

/** Tempo state the comparison needs: the derived views of both Clips and the Working_BPM selection. */
export interface ComparisonTempo {
  a: ClipTempoView;
  b: ClipTempoView;
  working: WorkingTempo;
}

/**
 * Builds the three views from the loaded Clips and the tempo state. Returns null when no cut
 * exists (a Clip is too short for a transition), in the unscaled or the scaled Clips.
 * The Current_Cut comes from `findCutPoint` on the unscaled Clips. The third view scales the Clips by the
 * Working_BPM scales (`scaleClip`, which keeps them inside the Speed_Scale_Range) and uses the Beat_Aware_Cut
 * of `findBeatAwareCut` when both Clips have a Tempo_Source, else the Current_Cut of the scaled Clips.
 */
export function buildComparisonFromTempo(clipA: Clip, clipB: Clip, tempo: ComparisonTempo): ComparisonViews | null {
  const currentCut = findCutPoint(clipA, clipB);
  if (currentCut === null) return null;

  const scaledA = scaleClip(clipA, tempo.working.scaleA);
  const scaledB = scaleClip(clipB, tempo.working.scaleB);
  const beats = buildBeatInputs(tempo.a, tempo.b, tempo.working, tempo.working.scaleA, tempo.working.scaleB);
  const res = findBeatAwareCut(scaledA, scaledB, {
    beatsA: beats?.beatsA ?? null,
    beatsB: beats?.beatsB ?? null,
    intervalFrames: beats?.intervalFrames ?? 0,
    beatAware: true,
  });
  const scaledCurrent = res.currentCut;
  if (scaledCurrent === null) return null;
  const beatAwareCut = res.beatTermActive ? res.beatAwareCut : null;
  return buildComparisonViews(clipA, clipB, currentCut, beatAwareCut, { a: scaledA, b: scaledB, cut: scaledCurrent });
}

/**
 * Length of the shared timeline in frames: the longest view (26.6). All views start at frame 0
 * together (start-aligned), so one playback frame is the same playback time in every view.
 */
export function comparisonLength(views: ComparisonViews): number {
  return Math.max(views.hardCut.length, views.plainInterpolation.frames.length, views.beatAwareBlend.frames.length);
}

/** The one PlaybackState that drives all three views. `advance` pauses it at the last frame (26.7). */
export function createComparisonPlayback(views: ComparisonViews): PlaybackState {
  return createPlaybackState(comparisonLength(views));
}

/** Frame index a view of `viewLength` frames shows at shared frame `i`: it holds its last frame past its end (26.6). */
export function comparisonFrameIndex(i: number, viewLength: number): number {
  if (viewLength <= 0) return 0;
  return Math.min(Math.max(i, 0), viewLength - 1);
}

export interface ComparisonFrame {
  pose: PoseFrame;
  source: FrameSource;
  /** Index into the view's own frames. */
  index: number;
  /** True when the view has ended and shows its last frame. */
  held: boolean;
}

export interface ComparisonFrames {
  hardCut: ComparisonFrame;
  plainInterpolation: ComparisonFrame;
  beatAwareBlend: ComparisonFrame;
}

function pick(frames: readonly PoseFrame[], sources: readonly FrameSource[], i: number): ComparisonFrame {
  const index = comparisonFrameIndex(i, frames.length);
  return { pose: frames[index], source: sources[index], index, held: i > frames.length - 1 };
}

/** The frame of each view at the shared playback frame `i`. */
export function comparisonFramesAt(views: ComparisonViews, i: number): ComparisonFrames {
  return {
    hardCut: pick(views.hardCut, views.hardCutSources, i),
    plainInterpolation: pick(views.plainInterpolation.frames, views.plainInterpolation.sources, i),
    beatAwareBlend: pick(views.beatAwareBlend.frames, views.beatAwareBlend.sources, i),
  };
}
