// Depth cue tests (mashup-video task 7.4; Requirements 43.9, 43.14, 43.15, 43.16, 43.17, 43.18).
// Property 16 (order, width range, darkening range, clamp, determinism, step limit, unfilled frames) and
// Property 17 (x and y unchanged) as example tests on the sample pair and on small synthetic clips.
import { describe, expect, it } from 'vitest';
import { SKELETON_BONES } from '../src/blend/skeleton';
import type { JointName } from '../src/blend/skeleton';
import type { FrameSource } from '../src/blend/types';
import { drawStickFigure } from '../src/ui/canvasView';
import {
  boneKey,
  computeDepthCue,
  DEPTH_MAX_DARKEN,
  DEPTH_MIN_WIDTH_MUL,
  DEPTH_RANGE_M,
  MAX_DEPTH_CUE_STEP,
  smoothedDepth,
} from '../src/ui/projection';
import { AREAS, clipB, deepFreeze, SAMPLE_CLIPS, sampleFrames, scaleFor, syntheticClip } from './figureFixtures';
import { RecordingContext } from './recordingContext';

const JOINTS = Object.keys(clipB.frames[0].joints) as JointName[];
const EPS = 1e-9;

describe('Property 16: depth cue order, width range, darkening range, clamp', () => {
  for (const [name, clip] of SAMPLE_CLIPS) {
    it(`orders the Bones far to near with ties in SKELETON_BONES order (Clip ${name})`, () => {
      for (const i of sampleFrames(clip)) {
        const cue = computeDepthCue(clip.frames, clip.sources, i);
        expect(cue.order).toHaveLength(SKELETON_BONES.length);
        expect(new Set(cue.order)).toEqual(new Set(SKELETON_BONES));
        const depth = (b: (typeof SKELETON_BONES)[number]): number =>
          (smoothedDepth(clip.frames, clip.sources, i, b.parent) + smoothedDepth(clip.frames, clip.sources, i, b.child)) / 2;
        for (let k = 1; k < cue.order.length; k++) {
          const prev = cue.order[k - 1];
          const next = cue.order[k];
          // Furthest (largest Smoothed_Depth) first, so the nearest Bones are drawn last and on top (43.9).
          expect(depth(prev)).toBeGreaterThanOrEqual(depth(next) - EPS);
          if (Math.abs(depth(prev) - depth(next)) < EPS) {
            expect(SKELETON_BONES.indexOf(prev)).toBeLessThan(SKELETON_BONES.indexOf(next));
          }
          // A further Bone is thinner and darker.
          expect(cue.widthMul[boneKey(prev)]).toBeLessThanOrEqual(cue.widthMul[boneKey(next)] + EPS);
          expect(cue.darken[boneKey(prev)]).toBeGreaterThanOrEqual(cue.darken[boneKey(next)] - EPS);
        }
      }
    });

    it(`keeps widths in 0.6 to 1.0, darkening in 0 to 0.4 and every Smoothed_Depth in plus or minus 0.5 m (Clip ${name})`, () => {
      for (const i of sampleFrames(clip)) {
        const cue = computeDepthCue(clip.frames, clip.sources, i);
        for (const bone of SKELETON_BONES) {
          const w = cue.widthMul[boneKey(bone)];
          const d = cue.darken[boneKey(bone)];
          expect(w).toBeGreaterThanOrEqual(DEPTH_MIN_WIDTH_MUL - EPS);
          expect(w).toBeLessThanOrEqual(1 + EPS);
          expect(d).toBeGreaterThanOrEqual(-EPS);
          expect(d).toBeLessThanOrEqual(DEPTH_MAX_DARKEN + EPS);
          // Both are linear in the same depth, so thinner always means darker by the same share of the range.
          expect(d).toBeCloseTo(1 - w, 9);
        }
        for (const joint of JOINTS) {
          const s = smoothedDepth(clip.frames, clip.sources, i, joint);
          expect(Math.abs(s)).toBeLessThanOrEqual(DEPTH_RANGE_M + EPS);
        }
      }
    });
  }

  it('varies over the dance: Clip B has both a near and a far Bone, so the cue is not constant', () => {
    let min = Infinity;
    let max = -Infinity;
    for (const i of sampleFrames(clipB)) {
      const w = Object.values(computeDepthCue(clipB.frames, clipB.sources, i).widthMul);
      min = Math.min(min, ...w);
      max = Math.max(max, ...w);
    }
    expect(max - min).toBeGreaterThan(0.1);
  });

  it('clamps the Smoothed_Depth to plus or minus 0.5 m and maps the extremes to width 0.6 and 1.0', () => {
    const far = syntheticClip(7, (f) => { for (const j of JOINTS) if (j !== 'pelvis') f.joints[j].z = f.joints.pelvis.z + 3; });
    const near = syntheticClip(7, (f) => { for (const j of JOINTS) if (j !== 'pelvis') f.joints[j].z = f.joints.pelvis.z - 3; });
    expect(smoothedDepth(far.frames, far.sources, 3, 'head')).toBe(DEPTH_RANGE_M);
    expect(smoothedDepth(near.frames, near.sources, 3, 'head')).toBe(-DEPTH_RANGE_M);
    const farCue = computeDepthCue(far.frames, far.sources, 3);
    const nearCue = computeDepthCue(near.frames, near.sources, 3);
    // 'neck>head' touches no pelvis joint, so both its joints sit at the clamp.
    expect(farCue.widthMul['neck>head']).toBeCloseTo(0.6, 9);
    expect(farCue.darken['neck>head']).toBeCloseTo(0.4, 9);
    expect(nearCue.widthMul['neck>head']).toBeCloseTo(1.0, 9);
    expect(nearCue.darken['neck>head']).toBeCloseTo(0, 9);
  });

  it('averages a window of 5 frames centred on the frame, fewer at the ends of the clip', () => {
    const clip = syntheticClip(9, (f, i) => { f.joints.head.z = f.joints.pelvis.z + 0.01 * i; });
    const at = (i: number): number => smoothedDepth(clip.frames, clip.sources, i, 'head');
    expect(at(4)).toBeCloseTo(0.04, 9); // frames 2 to 6
    expect(at(0)).toBeCloseTo(0.01, 9); // frames 0 to 2
    expect(at(8)).toBeCloseTo(0.07, 9); // frames 6 to 8
  });
});

describe('Property 16: determinism and the per-frame step limit', () => {
  it('returns identical results for the same input, whatever was computed in between', () => {
    for (const [, clip] of SAMPLE_CLIPS) {
      for (const i of sampleFrames(clip)) {
        const first = computeDepthCue(clip.frames, clip.sources, i);
        computeDepthCue(clip.frames, clip.sources, (i + 7) % clip.frames.length);
        const second = computeDepthCue(structuredClone(clip.frames), [...clip.sources], i);
        expect(second).toEqual(first);
        expect(JSON.stringify(second)).toBe(JSON.stringify(first));
      }
    }
  });

  it('changes no Bone width multiplier by more than 0.1 between consecutive frames when the previous cue is passed', () => {
    for (const [, clip] of SAMPLE_CLIPS) {
      let previous = computeDepthCue(clip.frames, clip.sources, 0);
      for (let i = 1; i < clip.frames.length; i++) {
        const cue = computeDepthCue(clip.frames, clip.sources, i, previous);
        for (const bone of SKELETON_BONES) {
          const k = boneKey(bone);
          expect(Math.abs(cue.widthMul[k] - previous.widthMul[k])).toBeLessThanOrEqual(MAX_DEPTH_CUE_STEP + EPS);
          expect(cue.widthMul[k]).toBeGreaterThanOrEqual(DEPTH_MIN_WIDTH_MUL - EPS);
          expect(cue.widthMul[k]).toBeLessThanOrEqual(1 + EPS);
          expect(cue.darken[k]).toBeCloseTo(1 - cue.widthMul[k], 9);
        }
        previous = cue;
      }
    }
  });

  it('really limits a jump: far to near in one frame moves each width by exactly 0.1, and without a previous cue it does not', () => {
    const far = syntheticClip(7, (f) => { for (const j of JOINTS) if (j !== 'pelvis') f.joints[j].z = f.joints.pelvis.z + 3; });
    const near = syntheticClip(7, (f) => { for (const j of JOINTS) if (j !== 'pelvis') f.joints[j].z = f.joints.pelvis.z - 3; });
    const before = computeDepthCue(far.frames, far.sources, 3);
    const free = computeDepthCue(near.frames, near.sources, 3);
    const limited = computeDepthCue(near.frames, near.sources, 3, before);
    let moved = 0;
    for (const bone of SKELETON_BONES) {
      const k = boneKey(bone);
      const step = limited.widthMul[k] - before.widthMul[k];
      expect(Math.abs(step)).toBeLessThanOrEqual(MAX_DEPTH_CUE_STEP + EPS);
      if (Math.abs(free.widthMul[k] - before.widthMul[k]) > MAX_DEPTH_CUE_STEP + EPS) {
        expect(step).toBeCloseTo(MAX_DEPTH_CUE_STEP, 9);
        moved++;
      }
    }
    expect(moved).toBeGreaterThan(0);
    // A scrub or jump passes no previous cue, so the result is the pure function of the frames.
    expect(free).toEqual(computeDepthCue(near.frames, near.sources, 3));
  });
});

describe('Property 16: unfilled frames are left out of the average', () => {
  it('averages the other frames of the window when the middle frame is unfilled', () => {
    const clip = syntheticClip(
      5,
      (f, i) => { f.joints.rightWrist.z = f.joints.pelvis.z + (i === 2 ? 9 : 0.1); },
      ['detected', 'detected', 'unfilled', 'detected', 'detected'],
    );
    expect(smoothedDepth(clip.frames, clip.sources, 2, 'rightWrist')).toBeCloseTo(0.1, 9);
    // The same frames counted as detected pull the average up to the clamp.
    const counted: FrameSource[] = clip.sources.map(() => 'detected');
    expect(smoothedDepth(clip.frames, counted, 2, 'rightWrist')).toBe(DEPTH_RANGE_M);
  });

  it('gives the same cue whatever an unfilled frame contains', () => {
    const sources: FrameSource[] = clipB.sources.map((s, i) => (i === 61 ? 'unfilled' : s));
    const garbage = structuredClone(clipB.frames);
    for (const j of JOINTS) garbage[61].joints[j].z = 50;
    for (const i of [59, 60, 61, 62, 63]) {
      expect(computeDepthCue(garbage, sources, i)).toEqual(computeDepthCue(clipB.frames, sources, i));
    }
  });

  it('gives depth 0 for a window with no usable frame', () => {
    const clip = syntheticClip(5, (f) => { f.joints.head.z = f.joints.pelvis.z + 0.4; }, Array(5).fill('unfilled'));
    expect(smoothedDepth(clip.frames, clip.sources, 2, 'head')).toBe(0);
  });
});

describe('Property 17: the depth cue leaves x and y unchanged', () => {
  it('does not write to the pose data, which is frozen here', () => {
    const frames = deepFreeze(structuredClone(clipB.frames));
    const before = JSON.stringify(frames);
    for (const i of sampleFrames(clipB)) computeDepthCue(frames, clipB.sources, i);
    expect(JSON.stringify(frames)).toBe(before);
  });

  for (const follow of [false, true]) {
    it(`draws every joint of the stick figure at the same x and y with and without the cue (Follow_Camera ${follow})`, () => {
      for (const [, clip] of SAMPLE_CLIPS) {
        for (const area of AREAS) {
          const scale = scaleFor(clip, area);
          for (const i of sampleFrames(clip)) {
            const centres = (withCue: boolean): string[] => {
              const ctx = new RecordingContext(area.widthPx, area.heightPx);
              const extras = withCue ? { depth: computeDepthCue(clip.frames, clip.sources, i) } : {};
              drawStickFigure(ctx.asCtx(), clip.frames[i], area, scale, false, follow, undefined, extras);
              return [...new Set(ctx.arcs.map((a) => `${a.x.toFixed(6)},${a.y.toFixed(6)}`))].sort();
            };
            const plain = centres(false);
            expect(plain.length).toBe(JOINTS.length);
            expect(centres(true)).toEqual(plain);
          }
        }
      }
    });
  }
});

