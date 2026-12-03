// Shared inputs of the figure tests (depth cue, facing cue, Follow-camera bounce, the three renderers).
// The sample clips go through the same smoothing and gap filling as the page (src/main.ts).
import type { Clip, FrameSource, PoseFrame } from '../src/blend/types';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps, smoothClip } from '../src/extract/smoothing';
import { medianBoneLengths } from '../src/ui/projection';
import type { DrawingArea } from '../src/ui/projection';
import { viewScale } from '../src/ui/canvasView';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

export function appClip(json: string, name: string): Clip {
  const { filled } = fillGaps(smoothClip(parseSampleClip(json, name).raw.frames));
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

export const clipA: Clip = appClip(sampleA, 'a.json');
export const clipB: Clip = appClip(sampleB, 'b.json');
export const SAMPLE_CLIPS: [string, Clip][] = [['A', clipA], ['B', clipB]];

export const AREAS: DrawingArea[] = [
  { widthPx: 640, heightPx: 360 },
  { widthPx: 360, heightPx: 640 },
];

/** About 14 frames spread over the clip, always including the last. */
export function sampleFrames(clip: Clip): number[] {
  const n = clip.frames.length;
  const idx: number[] = [];
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 13))) idx.push(i);
  idx.push(n - 1);
  return idx;
}

export function scaleFor(clip: Clip, area: DrawingArea): number {
  return viewScale(medianBoneLengths(clip), area);
}

/** A copy of a real frame, so every joint exists. */
export function baseFrame(): PoseFrame {
  return structuredClone(clipB.frames[0]);
}

/** Frames cloned from one real frame, each changed by `edit(frame, index)`. */
export function syntheticClip(n: number, edit: (f: PoseFrame, i: number) => void, sources?: FrameSource[]): Clip {
  const frames = Array.from({ length: n }, (_, i) => {
    const f = baseFrame();
    edit(f, i);
    return f;
  });
  return { frames, sources: sources ?? frames.map((): FrameSource => 'detected') };
}

/** Freezes a frame list deeply, so any write to a pose by the code under test throws in strict mode. */
export function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
  }
  return value;
}
