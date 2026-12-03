// Task 4.12: no beat jump at the cut (Requirement 32.1, 32.3).
// Runs the real pipeline on a pair of Clips: estimateMotionTempo, resolveClipTempo,
// selectWorkingBpm, scaleClip, buildBeatInputs, findBeatAwareCut and buildBeatSchedule, then checks
// the scheduled kick times (Generated_Beat) and the crossfade player's pure functions (clip audio).
// Sample pair: the owner decision "Keep the rule" applies, so the pair falls back (both Clips
// unscaled, beat at A's tempo). A synthetic pair that fits the Speed_Scale_Range covers the
// scaled case. No audio nodes, no network.
import { describe, expect, it } from 'vitest';
import { buildBeatSchedule, type BeatEvent } from '../src/audio/beatSchedule';
import { crossfadeRates, sourceOffsetSeconds } from '../src/audio/crossfade';
import { scaleClip } from '../src/blend/timeScale';
import type { Clip, FrameSource, PoseFrame, TransitionSettings } from '../src/blend/types';
import type { JointName } from '../src/blend/skeleton';
import { findBeatAwareCut } from '../src/extract/beatPhase';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import { buildBeatInputs } from '../src/tempo/beatInputs';
import { resolveClipTempo } from '../src/tempo/tempoSource';
import {
  SPEED_SCALE_MAX,
  SPEED_SCALE_MIN,
  type ClipTempo,
  type TempoEstimate,
  type WorkingTempo,
} from '../src/tempo/tempoTypes';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const FPS = 30;
/** Beat_Jump_Tolerance (Requirement 32, owner question 7): 30 ms. */
const BEAT_JUMP_TOLERANCE_S = 0.03;

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

const JOINTS: JointName[] = [
  'pelvis', 'spine', 'neck', 'head',
  'leftShoulder', 'leftElbow', 'leftWrist',
  'rightShoulder', 'rightElbow', 'rightWrist',
  'leftHip', 'leftKnee', 'leftAnkle', 'leftHeel', 'leftToe',
  'rightHip', 'rightKnee', 'rightAnkle', 'rightHeel', 'rightToe',
];
const MOVING: JointName[] = ['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftWrist', 'rightWrist'];

function staticFrame(): PoseFrame {
  const joints = {} as PoseFrame['joints'];
  JOINTS.forEach((name, i) => { joints[name] = { x: i * 0.01, y: i * 0.02, z: 0 }; });
  return { joints, hipScreen: { x: 0.5, y: 0.5 } };
}

/** One speed pulse per beat, so the motion estimate finds a known period. */
function periodicClip(bpm: number, frames = 600): Clip {
  const beatHz = bpm / 60;
  const pos = new Array<number>(MOVING.length).fill(0);
  const out: PoseFrame[] = [];
  for (let i = 0; i < frames; i++) {
    const pulse = ((1 + Math.cos(2 * Math.PI * beatHz * (i / FPS))) / 2) ** 3;
    const frame = staticFrame();
    MOVING.forEach((name, k) => {
      pos[k] += (pulse * (0.5 + 0.1 * k)) / FPS;
      frame.joints[name] = { x: pos[k], y: frame.joints[name].y, z: 0 };
    });
    out.push(frame);
  }
  return { frames: out, sources: out.map((): FrameSource => 'detected') };
}

function tempoOf(motion: TempoEstimate): ClipTempo {
  return { motion, audio: null, manualBpm: null, chosenSource: 'auto', octaveExponent: 0, beatOffsetMs: 0 };
}

interface Pipeline {
  working: WorkingTempo;
  settings: TransitionSettings;
  window: { startSeconds: number; endSeconds: number };
  totalSeconds: number;
  events: BeatEvent[];
  kicks: number[];
}

async function runPipeline(clipA: Clip, clipB: Clip): Promise<Pipeline> {
  const estA = await estimateMotionTempo(clipA);
  const estB = await estimateMotionTempo(clipB);
  expect(estA).not.toBeNull();
  expect(estB).not.toBeNull();
  const viewA = resolveClipTempo(tempoOf(estA!), false, { durationSeconds: clipA.frames.length / FPS });
  const viewB = resolveClipTempo(tempoOf(estB!), false, { durationSeconds: clipB.frames.length / FPS });
  const working = selectWorkingBpm(viewA, viewB, null);
  expect(working.bpm).not.toBeNull();

  const scaledA = scaleClip(clipA, working.scaleA);
  const scaledB = scaleClip(clipB, working.scaleB);
  const beats = buildBeatInputs(viewA, viewB, working, working.scaleA, working.scaleB);
  expect(beats).not.toBeNull();
  const cut = findBeatAwareCut(scaledA, scaledB, {
    beatsA: beats!.beatsA,
    beatsB: beats!.beatsB,
    intervalFrames: beats!.intervalFrames,
    beatAware: true,
  });
  const settings = cut.proposed;
  expect(settings).not.toBeNull();

  const window = {
    startSeconds: settings!.transitionStart / FPS,
    endSeconds: (settings!.transitionStart + settings!.transitionLength) / FPS,
  };
  const totalSeconds = (settings!.transitionStart + scaledB.frames.length - settings!.bStart) / FPS;
  // Beat times on the Output_Timeline: A as is, B shifted so B_Start sits at Transition_Start.
  const beatsAOut = beats!.beatsA.beatFrames.map((f) => f / FPS);
  const beatsBOut = beats!.beatsB.beatFrames.map((f) => (f - settings!.bStart + settings!.transitionStart) / FPS);
  const events = buildBeatSchedule(working.bpm!, beatsAOut, beatsBOut, window, totalSeconds);
  const kicks = events.filter((e) => e.kind === 'kick').map((e) => e.timeSeconds);
  return { working, settings: settings!, window, totalSeconds, events, kicks };
}

/** Requirement 32.1 and 32.3 on the scheduled kick times. */
function expectNoBeatJump(p: Pipeline): void {
  const interval = 60 / p.working.bpm!;
  const { kicks, window } = p;
  expect(kicks.length).toBeGreaterThan(2);

  // Constant inter-onset intervals through the window and across the cut.
  for (let i = 1; i < kicks.length; i++) {
    expect(Math.abs(kicks[i] - kicks[i - 1] - interval)).toBeLessThanOrEqual(BEAT_JUMP_TOLERANCE_S);
  }

  // The last kick before the window end and the first kick at or after it.
  const before = kicks.filter((t) => t < window.endSeconds);
  const after = kicks.filter((t) => t >= window.endSeconds);
  expect(before.length).toBeGreaterThan(0);
  expect(after.length).toBeGreaterThan(0);
  const gap = after[0] - before[before.length - 1];
  expect(Math.abs(gap - interval)).toBeLessThanOrEqual(BEAT_JUMP_TOLERANCE_S);

  // Same check across the window start, where the beat must not change either.
  const beforeStart = kicks.filter((t) => t < window.startSeconds);
  const fromStart = kicks.filter((t) => t >= window.startSeconds);
  if (beforeStart.length > 0 && fromStart.length > 0) {
    const g = fromStart[0] - beforeStart[beforeStart.length - 1];
    expect(Math.abs(g - interval)).toBeLessThanOrEqual(BEAT_JUMP_TOLERANCE_S);
  }
}

/** Clip-audio source: B's audio time stays continuous at the window start (Requirement 32.2). */
function expectClipAudioContinuous(p: Pipeline): void {
  const { working, settings, window } = p;
  const { rateA, rateB } = crossfadeRates(working);
  expect(rateA).toBe(working.scaleA);
  expect(rateB).toBe(working.scaleB);
  for (const r of [rateA, rateB]) {
    expect(r).toBeGreaterThanOrEqual(SPEED_SCALE_MIN);
    expect(r).toBeLessThanOrEqual(SPEED_SCALE_MAX);
  }

  const bStartSeconds = settings.bStart / FPS;
  // Same call as createCrossfadePlayer makes for Clip B, and for Clip A at output time 0.
  const bAt = (t: number): number => sourceOffsetSeconds(t, window.startSeconds, bStartSeconds * rateB, rateB);
  const aAt = (t: number): number => sourceOffsetSeconds(t, 0, 0, rateA);

  // At the window start, B's buffer position is the original time of scaled frame B_Start,
  // and A's is the original time of scaled frame Transition_Start.
  expect(bAt(window.startSeconds)).toBeCloseTo((settings.bStart * rateB) / FPS, 9);
  expect(aAt(window.startSeconds)).toBeCloseTo((settings.transitionStart * rateA) / FPS, 9);

  // Position on B's scaled timeline (buffer position / rate) advances one second per output second,
  // so it matches the video frame bStart + i - transitionStart on every frame of the window.
  for (let i = 0; i <= settings.transitionLength; i += 5) {
    const t = window.startSeconds + i / FPS;
    expect(bAt(t) / rateB).toBeCloseTo((settings.bStart + i) / FPS, 9);
    expect(aAt(t) / rateA).toBeCloseTo((settings.transitionStart + i) / FPS, 9);
  }
}

describe('beat jump on the sample pair (owner decision: Keep the rule, fallback)', () => {
  it('takes the fallback: both Clips unscaled, beat at A\'s tempo', async () => {
    const p = await runPipeline(loadSample(sampleA, 'a.json'), loadSample(sampleB, 'b.json'));
    expect(p.working.origin).toBe('fallback');
    expect(p.working.warning).toBe('out-of-range');
    expect(p.working.scaleA).toBe(1);
    expect(p.working.scaleB).toBe(1);
    expect(p.working.fallbackClip).toBe('A');
    expect(p.working.bpm).toBeCloseTo(66.5, 0);
  });

  it('Generated_Beat: constant intervals through the window and across the cut', async () => {
    const p = await runPipeline(loadSample(sampleA, 'a.json'), loadSample(sampleB, 'b.json'));
    expectNoBeatJump(p);
  });

  it('clip audio: rates are 1 and B\'s audio time is continuous at the window start', async () => {
    const p = await runPipeline(loadSample(sampleA, 'a.json'), loadSample(sampleB, 'b.json'));
    const { rateA, rateB } = crossfadeRates(p.working);
    expect([rateA, rateB]).toEqual([1, 1]);
    expectClipAudioContinuous(p);
  });
});

describe('beat jump on a synthetic pair inside the Speed_Scale_Range (scaled)', () => {
  const make = (): [Clip, Clip] => [periodicClip(100), periodicClip(108)];

  it('is not a fallback and scales at least one Clip inside 0.85 to 1.15', async () => {
    const [a, b] = make();
    const p = await runPipeline(a, b);
    expect(p.working.origin).toBe('auto');
    expect(p.working.warning).toBeNull();
    expect(p.working.scaleA !== 1 || p.working.scaleB !== 1).toBe(true);
    for (const s of [p.working.scaleA, p.working.scaleB]) {
      expect(s).toBeGreaterThanOrEqual(SPEED_SCALE_MIN);
      expect(s).toBeLessThanOrEqual(SPEED_SCALE_MAX);
    }
  });

  it('Generated_Beat: constant intervals through the window and across the cut', async () => {
    const [a, b] = make();
    expectNoBeatJump(await runPipeline(a, b));
  });

  it('clip audio: rates equal the scales and B\'s audio time is continuous at the window start', async () => {
    const [a, b] = make();
    expectClipAudioContinuous(await runPipeline(a, b));
  });
});
