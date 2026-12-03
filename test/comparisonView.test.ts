// Integration tests for the comparison view (mashup-video task 3.6; Requirements 26.1, 26.4 to 26.8, 8.1, 8.2).
import { describe, expect, it } from 'vitest';
import { Blender } from '../src/blend/blender';
import { add, boneDirection, boneLength, scale as scaleVec } from '../src/blend/geometry';
import { ROOT_JOINT, SKELETON_BONES } from '../src/blend/skeleton';
import { scaleClip } from '../src/blend/timeScale';
import type { Clip, PoseFrame, TransitionSettings } from '../src/blend/types';
import { findCutPoint } from '../src/extract/cutPointSearch';
import { parseSampleClip } from '../src/extract/sampleClip';
import type { ClipTempoView, WorkingTempo } from '../src/tempo/tempoTypes';
import {
  BEAT_AWARE_LABEL,
  BEAT_AWARE_NO_BEAT_LABEL,
  buildComparisonFromTempo,
  buildComparisonViews,
  comparisonFramesAt,
  comparisonLength,
  createComparisonPlayback,
  HARD_CUT_LABEL,
  PLAIN_INTERPOLATION_LABEL,
  type ComparisonViews,
} from '../src/ui/comparisonView';
import { advance, pause, play, scrub } from '../src/ui/playback';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

function loadClip(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const frames = raw.frames.map((f) => {
    if (f === null) throw new Error(`${name} has an undetected frame`);
    return f;
  });
  return { frames, sources: frames.map(() => 'detected' as const) };
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y);
  const mid = s.length >> 1;
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Rebuilds every frame from the clip's own per-Bone median lengths: one fixed length per Bone. */
function withConstantBoneLengths(clip: Clip): Clip {
  const lengths = SKELETON_BONES.map((bone) => median(clip.frames.map((f) => boneLength(f, bone))));
  const frames = clip.frames.map((frame): PoseFrame => {
    const joints = { [ROOT_JOINT]: { ...frame.joints[ROOT_JOINT] } } as PoseFrame['joints'];
    SKELETON_BONES.forEach((bone, b) => {
      joints[bone.child] = add(joints[bone.parent], scaleVec(boneDirection(frame, bone), lengths[b]));
    });
    return { joints, hipScreen: { ...frame.hipScreen } };
  });
  return { frames, sources: [...clip.sources] };
}

const sampleClipA = loadClip(sampleA, 'a.json');
const sampleClipB = loadClip(sampleB, 'b.json');
const constantA = withConstantBoneLengths(sampleClipA);
const constantB = withConstantBoneLengths(sampleClipB);

const pairs: Array<[string, Clip, Clip]> = [
  ['sample pair', sampleClipA, sampleClipB],
  ['constant-bone-length pair', constantA, constantB],
];

function requireCut(a: Clip, b: Clip): TransitionSettings {
  const cut = findCutPoint(a, b);
  if (cut === null) throw new Error('no cut for the pair');
  return cut;
}

function tempoView(source: ClipTempoView['source'], bpm: number | null, seconds: number): ClipTempoView {
  const beatTimes: number[] = [];
  if (bpm !== null) for (let t = 0; t < seconds; t += 60 / bpm) beatTimes.push(t);
  return { source, clipBpm: bpm, beatTimes, confidence: bpm === null ? null : 1 };
}

function working(bpm: number | null, scaleA: number, scaleB: number): WorkingTempo {
  return {
    bpm,
    origin: bpm === null ? 'none' : 'auto',
    scaleA,
    scaleB,
    interpretationA: 0,
    interpretationB: 0,
    totalScaling: scaleA * scaleB,
    derivedFrom: null,
    warning: null,
    computedScaleA: null,
    computedScaleB: null,
    fallbackReason: null,
    fallbackClip: null,
    offerBarBoundaryCut: false,
  };
}

function expectSameFrames(actual: PoseFrame[], expected: PoseFrame[]): void {
  expect(actual.length).toBe(expected.length);
  actual.forEach((f, i) => expect(f).toEqual(expected[i]));
}

function viewLengths(v: ComparisonViews): number[] {
  return [v.hardCut.length, v.plainInterpolation.frames.length, v.beatAwareBlend.frames.length];
}

describe.each(pairs)('comparison view on the %s', (_name, clipA, clipB) => {
  const currentCut = requireCut(clipA, clipB);
  const scaledA = scaleClip(clipA, 0.9);
  const scaledB = scaleClip(clipB, 1.1);
  const scaledCut = requireCut(scaledA, scaledB);
  const beatCut: TransitionSettings = { ...scaledCut, transitionLength: scaledCut.transitionLength };
  const noBeat = buildComparisonViews(clipA, clipB, currentCut, null, null);
  const withBeat = buildComparisonViews(clipA, clipB, currentCut, beatCut, { a: scaledA, b: scaledB, cut: scaledCut });

  it('hard cut is exactly the A frames then the B frames, with no blending (26.4)', () => {
    const expected = [...clipA.frames.slice(0, currentCut.transitionStart), ...clipB.frames.slice(currentCut.bStart)];
    expect(noBeat.hardCut.length).toBe(currentCut.transitionStart + clipB.frames.length - currentCut.bStart);
    expectSameFrames(noBeat.hardCut, expected);
    noBeat.hardCut.forEach((f, i) => {
      const src = i < currentCut.transitionStart ? clipA.frames[i] : clipB.frames[currentCut.bStart + i - currentCut.transitionStart];
      expect(f).toBe(src);
    });
  });

  it('plain interpolation equals a direct Blender call on unscaled clips with the Current_Cut (26.5)', () => {
    const direct = new Blender(clipA, clipB, currentCut, { referenceClip: clipA }).blendClip();
    expectSameFrames(noBeat.plainInterpolation.frames, direct);
    expectSameFrames(withBeat.plainInterpolation.frames, direct);
    expect(withBeat.cuts.plainInterpolation).toEqual(currentCut);
    expect(withBeat.cuts.hardCut).toEqual(currentCut);
  });

  it('beat-aware view uses the Beat_Aware_Cut on the scaled clips (26.8)', () => {
    const direct = new Blender(scaledA, scaledB, beatCut, { referenceClip: clipA }).blendClip();
    expectSameFrames(withBeat.beatAwareBlend.frames, direct);
    expect(withBeat.beatTermActive).toBe(true);
    expect(withBeat.cuts.beatAwareBlend).toEqual(beatCut);
    expect(withBeat.labels).toEqual([HARD_CUT_LABEL, PLAIN_INTERPOLATION_LABEL, BEAT_AWARE_LABEL]);
  });

  it('with no tempo source the third view uses the Current_Cut and the "no beat term" label (26.8)', () => {
    expect(noBeat.beatTermActive).toBe(false);
    expect(noBeat.labels[2]).toBe(BEAT_AWARE_NO_BEAT_LABEL);
    expect(noBeat.labels[2]).toContain('no beat term');
    expect(noBeat.cuts.beatAwareBlend).toEqual(currentCut);
    expectSameFrames(noBeat.beatAwareBlend.frames, noBeat.plainInterpolation.frames);

    const none = tempoView('none', null, 10);
    const views = buildComparisonFromTempo(clipA, clipB, { a: none, b: none, working: working(null, 1, 1) });
    expect(views).not.toBeNull();
    expect(views!.beatTermActive).toBe(false);
    expect(views!.labels[2]).toBe(BEAT_AWARE_NO_BEAT_LABEL);
    expect(views!.cuts.beatAwareBlend).toEqual(currentCut);
  });

  it('buildComparisonFromTempo with two manual sources scales the clips and activates the beat term', () => {
    const seconds = Math.max(clipA.frames.length, clipB.frames.length) / 30 + 1;
    const a = tempoView('manual', 110, seconds);
    const b = tempoView('manual', 100, seconds);
    const w = working(105, 0.95, 1.05);
    const views = buildComparisonFromTempo(clipA, clipB, { a, b, working: w });
    expect(views).not.toBeNull();
    expect(views!.beatTermActive).toBe(true);
    expect(views!.labels[2]).toBe(BEAT_AWARE_LABEL);
    const sA = scaleClip(clipA, 0.95);
    const sB = scaleClip(clipB, 1.05);
    const direct = new Blender(sA, sB, views!.cuts.beatAwareBlend, { referenceClip: clipA }).blendClip();
    expectSameFrames(views!.beatAwareBlend.frames, direct);
    expectSameFrames(views!.plainInterpolation.frames, noBeat.plainInterpolation.frames);
  });

  it.each([
    ['without beat term', noBeat],
    ['with beat term', withBeat],
  ])('one PlaybackState keeps the views on the same frame index (%s) (26.3, 26.6, 26.7)', (_label, views) => {
    const length = comparisonLength(views);
    expect(length).toBe(Math.max(...viewLengths(views)));
    const lengths = viewLengths(views);
    let state = createComparisonPlayback(views);
    expect(state.length).toBe(length);

    const check = (): void => {
      const f = comparisonFramesAt(views, state.frame);
      const frames = [f.hardCut, f.plainInterpolation, f.beatAwareBlend];
      frames.forEach((view, v) => {
        expect(view.index).toBe(Math.min(state.frame, lengths[v] - 1));
        expect(view.held).toBe(state.frame > lengths[v] - 1);
        // Within 1 frame of the shared frame while the view has not ended.
        if (!view.held) expect(view.index).toBe(state.frame);
      });
    };

    check();
    state = play(state);
    for (let n = 0; n < 5; n++) {
      state = advance(state, 100);
      check();
    }
    const pausedAt = state.frame;
    state = pause(state);
    state = advance(state, 1000);
    expect(state.frame).toBe(pausedAt);
    check();
    for (const target of [0, Math.floor(length / 2), length - 1, length + 50, -5]) {
      state = scrub(state, target);
      expect(state.frame).toBe(Math.min(Math.max(target, 0), length - 1));
      check();
    }
    // Play to the end: all views pause at the last frame together.
    state = scrub(pause(state), 0);
    state = play(state);
    state = advance(state, (length + 10) * 1000);
    expect(state.playing).toBe(false);
    expect(state.frame).toBe(length - 1);
    check();
  });

  it('views shorter than the timeline hold their last frame with held=true (26.6)', () => {
    const views = withBeat;
    const length = comparisonLength(views);
    const lengths = viewLengths(views);
    const last = comparisonFramesAt(views, length - 1);
    const lasts = [last.hardCut, last.plainInterpolation, last.beatAwareBlend];
    const shorter = lengths.filter((l) => l < length);
    expect(shorter.length).toBeGreaterThan(0);
    lasts.forEach((view, v) => {
      expect(view.held).toBe(lengths[v] < length);
      expect(view.index).toBe(lengths[v] - 1);
    });
    expect(last.hardCut.pose).toBe(views.hardCut[lengths[0] - 1]);
    expect(last.plainInterpolation.pose).toBe(views.plainInterpolation.frames[lengths[1] - 1]);
    expect(last.beatAwareBlend.pose).toBe(views.beatAwareBlend.frames[lengths[2] - 1]);
    // The longest view is never held.
    expect(lasts.some((v) => !v.held)).toBe(true);
  });
});

describe('bone lengths on the blend views (constant-bone-length pair)', () => {
  const currentCut = requireCut(constantA, constantB);
  const sA = scaleClip(constantA, 0.9);
  const sB = scaleClip(constantB, 1.1);
  const sCut = requireCut(sA, sB);
  const views = buildComparisonViews(constantA, constantB, currentCut, sCut, { a: sA, b: sB, cut: sCut });
  const reference = new Blender(constantA, constantB, currentCut, { referenceClip: constantA });

  it.each([
    ['plain interpolation', views.plainInterpolation],
    ['beat-aware blend', views.beatAwareBlend],
  ])('%s keeps every bone at its Reference_Length on every frame', (_n, clip) => {
    expect(clip.frames.length).toBeGreaterThan(0);
    clip.frames.forEach((frame) => {
      for (const bone of SKELETON_BONES) {
        const ref = reference.referenceLength(bone);
        expect(Math.abs(boneLength(frame, bone) - ref)).toBeLessThanOrEqual(1e-6 * ref + 1e-12);
      }
    });
  });
});

describe('A-with-A identity on the plain interpolation view (Requirement 8.1)', () => {
  it('reproduces a constant-length clip', () => {
    const cut: TransitionSettings = { transitionStart: 60, transitionLength: 20, bStart: 60 };
    const views = buildComparisonViews(constantA, constantA, cut, null, null);
    expect(views.plainInterpolation.frames.length).toBe(constantA.frames.length);
    views.plainInterpolation.frames.forEach((frame, i) => {
      for (const joint of Object.keys(frame.joints) as Array<keyof PoseFrame['joints']>) {
        const p = frame.joints[joint];
        const q = constantA.frames[i].joints[joint];
        expect(Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y), Math.abs(p.z - q.z))).toBeLessThanOrEqual(1e-6);
      }
    });
  });
});

describe('comparison view writes nothing back into the Clip data (Requirements 8.1 to 8.3)', () => {
  it('leaves both input Clips and the scaled Clips unchanged after building the views', () => {
    const cut = requireCut(sampleClipA, sampleClipB);
    const sA = scaleClip(sampleClipA, 0.9);
    const sB = scaleClip(sampleClipB, 1.1);
    const sCut = requireCut(sA, sB);
    const before = JSON.stringify([sampleClipA, sampleClipB, sA, sB]);
    const views = buildComparisonViews(sampleClipA, sampleClipB, cut, sCut, { a: sA, b: sB, cut: sCut });
    comparisonFramesAt(views, 0);
    comparisonFramesAt(views, comparisonLength(views) - 1);
    expect(JSON.stringify([sampleClipA, sampleClipB, sA, sB])).toBe(before);
  });
});
