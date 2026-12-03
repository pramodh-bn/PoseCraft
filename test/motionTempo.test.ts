import { describe, expect, it } from 'vitest';
import type { JointName } from '../src/blend/skeleton';
import type { Clip, FrameSource, PoseFrame } from '../src/blend/types';
import { estimateMotionTempo, MIN_USABLE_FRAMES } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps, smoothClip } from '../src/extract/smoothing';
import { MOTION_BPM_MAX, MOTION_BPM_MIN, type TempoEstimate } from '../src/tempo/tempoTypes';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const FPS = 30;

const JOINTS: JointName[] = [
  'pelvis', 'spine', 'neck', 'head',
  'leftShoulder', 'leftElbow', 'leftWrist',
  'rightShoulder', 'rightElbow', 'rightWrist',
  'leftHip', 'leftKnee', 'leftAnkle', 'leftHeel', 'leftToe',
  'rightHip', 'rightKnee', 'rightAnkle', 'rightHeel', 'rightToe',
];
const MOVING: JointName[] = ['leftHip', 'rightHip', 'leftKnee', 'rightKnee', 'leftWrist', 'rightWrist'];

function loadSample(json: string, name: string): Clip {
  // Unsmoothed, as in the design spike, so the known BPM values hold.
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

function staticFrame(): PoseFrame {
  const joints = {} as PoseFrame['joints'];
  JOINTS.forEach((name, i) => { joints[name] = { x: i * 0.01, y: i * 0.02, z: 0 }; });
  return { joints, hipScreen: { x: 0.5, y: 0.5 } };
}

/**
 * One speed pulse per beat: the moving joints advance by a pulse-shaped speed, so the
 * pelvis-relative speed signal has a known period of 60 / bpm seconds.
 */
function periodicClip(bpm: number, frames = 600): Clip {
  const beatHz = bpm / 60;
  const pos = new Array<number>(MOVING.length).fill(0);
  const out: PoseFrame[] = [];
  for (let i = 0; i < frames; i++) {
    const t = i / FPS;
    const pulse = ((1 + Math.cos(2 * Math.PI * beatHz * t)) / 2) ** 3;
    const frame = staticFrame();
    MOVING.forEach((name, k) => {
      pos[k] += (pulse * (0.5 + 0.1 * k)) / FPS;
      frame.joints[name] = { x: pos[k], y: frame.joints[name].y, z: 0 };
    });
    out.push(frame);
  }
  return { frames: out, sources: out.map((): FrameSource => 'detected') };
}

function expectValid(e: TempoEstimate | null): TempoEstimate {
  expect(e).not.toBeNull();
  const est = e as TempoEstimate;
  expect(est.bpm).toBeGreaterThanOrEqual(MOTION_BPM_MIN);
  expect(est.bpm).toBeLessThanOrEqual(MOTION_BPM_MAX);
  expect(est.confidence).toBeGreaterThanOrEqual(0);
  expect(est.confidence).toBeLessThanOrEqual(1);
  expect(est.source).toBe('motion estimate');
  expect(est.beatTimes.length).toBeGreaterThan(0);
  for (let i = 1; i < est.beatTimes.length; i++) {
    expect(est.beatTimes[i]).toBeGreaterThan(est.beatTimes[i - 1]);
  }
  return est;
}

describe('estimateMotionTempo on the sample clips', () => {
  const samples: [string, Clip][] = [
    ['A', loadSample(sampleA, 'a.json')],
    ['B', loadSample(sampleB, 'b.json')],
  ];

  for (const [label, clip] of samples) {
    it(`returns a valid, repeatable estimate for sample ${label}`, async () => {
      const first = expectValid(await estimateMotionTempo(clip));
      const second = await estimateMotionTempo(clip);
      expect(second).toEqual(first);
    });
  }

  it('gives sample A about 66.5 BPM with moderate confidence', async () => {
    const est = expectValid(await estimateMotionTempo(samples[0][1]));
    expect(est.bpm).toBeCloseTo(66.5, 0);
    expect(est.confidence).toBeGreaterThan(0.6);
  });

  it('gives sample B about 95 BPM without pinning its confidence', async () => {
    const est = expectValid(await estimateMotionTempo(samples[1][1]));
    expect(est.bpm).toBeCloseTo(95, 0);
  });
});

describe('estimateMotionTempo on synthetic periodic motion', () => {
  for (const target of [65, 90, 110]) {
    it(`recovers ${target} BPM within 3 percent`, async () => {
      const est = expectValid(await estimateMotionTempo(periodicClip(target)));
      expect(Math.abs(est.bpm - target) / target).toBeLessThanOrEqual(0.03);
      expect(est.confidence).toBeGreaterThan(0.5);
    });
  }

  it('places beat times one period apart', async () => {
    const est = expectValid(await estimateMotionTempo(periodicClip(120)));
    const period = 60 / est.bpm;
    for (let i = 1; i < est.beatTimes.length; i++) {
      expect(est.beatTimes[i] - est.beatTimes[i - 1]).toBeCloseTo(period, 6);
    }
  });
});

describe('estimateMotionTempo null cases and unfilled frames', () => {
  it('returns null for a Clip with fewer than 90 usable frames', async () => {
    expect(await estimateMotionTempo(periodicClip(120, MIN_USABLE_FRAMES - 1))).toBeNull();
  });

  it('returns null when a long Clip has fewer than 90 usable frames', async () => {
    const clip = periodicClip(120, 300);
    clip.sources = clip.sources.map((s, i): FrameSource => (i < MIN_USABLE_FRAMES - 1 ? s : 'unfilled'));
    expect(await estimateMotionTempo(clip)).toBeNull();
  });

  it('returns a result for exactly 90 usable frames of a long enough signal', async () => {
    const clip = periodicClip(120, 90);
    expect(await estimateMotionTempo(clip)).not.toBeNull();
  });

  it('returns null for a flat Clip', async () => {
    const frames = Array.from({ length: 300 }, staticFrame);
    const sources = frames.map((): FrameSource => 'detected');
    expect(await estimateMotionTempo({ frames, sources })).toBeNull();
  });

  it('returns null for an empty Clip', async () => {
    expect(await estimateMotionTempo({ frames: [], sources: [] })).toBeNull();
  });

  it('ignores the content of Unfilled_Frames', async () => {
    const base = periodicClip(100, 600);
    const withGarbage = (seed: number): Clip => {
      const frames = base.frames.map((f) => structuredClone(f));
      const sources = base.sources.slice();
      for (let i = 200; i < 260; i++) {
        sources[i] = 'unfilled';
        for (const name of JOINTS) {
          frames[i].joints[name] = { x: seed * (i % 7), y: seed * (i % 5) - 3, z: seed };
        }
      }
      return { frames, sources };
    };
    const a = expectValid(await estimateMotionTempo(withGarbage(1)));
    const b = await estimateMotionTempo(withGarbage(50));
    expect(b).toEqual(a);
    expect(Math.abs(a.bpm - 100) / 100).toBeLessThanOrEqual(0.03);
  });
});

describe('estimateMotionTempo timing (Requirement 12.9)', () => {
  // Wall-clock gaps between timer ticks include scheduler noise on a loaded machine. Instead the
  // test times each synchronous chunk of the estimator between its yields (the work that actually
  // blocks input) and skips, visibly, when an idle baseline shows the machine is overloaded.
  const OVERLOAD_TICK_GAP_MS = 50;

  async function idleMaxTickGap(ticks: number): Promise<number> {
    let last = performance.now();
    let max = 0;
    for (let i = 0; i < ticks; i++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      const now = performance.now();
      max = Math.max(max, now - last);
      last = now;
    }
    return max;
  }

  it('never blocks the event loop for 100 ms while analysing a 600-frame Clip', async (ctx) => {
    const clip = periodicClip(110, 600);
    await estimateMotionTempo(clip); // warm up

    const baseline = await idleMaxTickGap(20);
    if (baseline > OVERLOAD_TICK_GAP_MS) {
      console.warn(`SKIPPED Requirement 12.9 timing test: machine overloaded (idle tick gap ${baseline.toFixed(1)} ms > ${OVERLOAD_TICK_GAP_MS} ms)`);
      ctx.skip();
      return;
    }

    const chunks: number[] = [];
    await estimateMotionTempo(clip, (ms) => chunks.push(ms));
    expect(chunks.length).toBeGreaterThanOrEqual(6); // initial analysis plus five sub-analyses
    expect(Math.max(...chunks)).toBeLessThan(100);
  });
});