import type { Vec3 } from '../blend/geometry';
import type { JointName } from '../blend/skeleton';
import type { PoseFrame } from '../blend/types';

export interface OneEuroParams { minCutoff: number; beta: number; dCutoff: number; }

/** Starting constants (Hz); tune by hand against the real clips. */
export const DEFAULT_ONE_EURO: OneEuroParams = { minCutoff: 1.0, beta: 0.3, dCutoff: 1.0 };

/** Sample_Rate in frames per second. */
const SAMPLE_RATE = 30;

function smoothingFactor(dt: number, cutoff: number): number {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

/**
 * One-euro filter (Casiez, Roussel, Vogel, CHI 2012) for a single scalar channel.
 * `timestamp` is in seconds. The first sample is returned unchanged. If the
 * timestamp does not advance, the nominal interval 1/sampleRate is used.
 */
export class OneEuroFilter {
  private prevValue: number | null = null;
  private prevDeriv = 0;
  private prevTime = 0;

  constructor(private readonly params: OneEuroParams, private readonly sampleRate: number) {}

  filter(value: number, timestamp: number): number {
    if (this.prevValue === null) {
      this.prevValue = value;
      this.prevDeriv = 0;
      this.prevTime = timestamp;
      return value;
    }
    let dt = timestamp - this.prevTime;
    if (!(dt > 0)) dt = 1 / this.sampleRate;

    const rawDeriv = (value - this.prevValue) / dt;
    const aD = smoothingFactor(dt, this.params.dCutoff);
    const deriv = aD * rawDeriv + (1 - aD) * this.prevDeriv;

    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(deriv);
    const a = smoothingFactor(dt, cutoff);
    const result = a * value + (1 - a) * this.prevValue;

    this.prevValue = result;
    this.prevDeriv = deriv;
    this.prevTime = timestamp;
    return result;
  }
}

/**
 * Applies an independent OneEuroFilter to every coordinate (world x, y, z per
 * joint; image x, y for hipScreen) across the non-null frames, in order.
 * Null frames stay null and do not feed the filters; timestamps are the
 * original frame indices at Sample_Rate.
 */
export function smoothClip(
  frames: (PoseFrame | null)[],
  params: OneEuroParams = DEFAULT_ONE_EURO,
): (PoseFrame | null)[] {
  const make = () => new OneEuroFilter(params, SAMPLE_RATE);
  const jointFilters = new Map<JointName, [OneEuroFilter, OneEuroFilter, OneEuroFilter]>();
  const hipFilters: [OneEuroFilter, OneEuroFilter] = [make(), make()];

  return frames.map((frame, index) => {
    if (frame === null) return null;
    const t = index / SAMPLE_RATE;
    const joints = {} as Record<JointName, Vec3>;
    for (const name of Object.keys(frame.joints) as JointName[]) {
      let fs = jointFilters.get(name);
      if (!fs) {
        fs = [make(), make(), make()];
        jointFilters.set(name, fs);
      }
      const p = frame.joints[name];
      joints[name] = { x: fs[0].filter(p.x, t), y: fs[1].filter(p.y, t), z: fs[2].filter(p.z, t) };
    }
    return {
      joints,
      hipScreen: {
        x: hipFilters[0].filter(frame.hipScreen.x, t),
        y: hipFilters[1].filter(frame.hipScreen.y, t),
      },
    };
  });
}

/** Longest run of Missing_Frames that is still a Short_Gap. */
const MAX_SHORT_GAP = 5;

export interface FilledFrame {
  pose: PoseFrame;
  source: 'detected' | 'interpolated' | 'unfilled';
  unfilled: boolean;
}

function lerpPose(a: PoseFrame, b: PoseFrame, t: number): PoseFrame {
  const joints = {} as Record<JointName, Vec3>;
  for (const name of Object.keys(a.joints) as JointName[]) {
    const p = a.joints[name];
    const q = b.joints[name];
    joints[name] = {
      x: p.x + (q.x - p.x) * t,
      y: p.y + (q.y - p.y) * t,
      z: p.z + (q.z - p.z) * t,
    };
  }
  return {
    joints,
    hipScreen: {
      x: a.hipScreen.x + (b.hipScreen.x - a.hipScreen.x) * t,
      y: a.hipScreen.y + (b.hipScreen.y - a.hipScreen.y) * t,
    },
  };
}

function copyPose(p: PoseFrame): PoseFrame {
  return lerpPose(p, p, 0);
}

/**
 * Fills Missing_Frames (nulls). Short_Gaps (<= 5) between two Detected_Frames
 * are linearly interpolated; Long_Gaps get unfilled frames holding a copy of the
 * nearest Detected_Frame before the gap; leading/trailing missing frames hold
 * the nearest Detected_Frame and count as unfilled.
 *
 * If no Detected_Frame exists there is no pose to copy, so `filled` is empty and
 * stats.unfilled === frames.length; the caller reports that as a clip error.
 */
export function fillGaps(frames: (PoseFrame | null)[]): {
  filled: FilledFrame[];
  stats: { missing: number; filled: number; unfilled: number };
} {
  const n = frames.length;
  const stats = { missing: 0, filled: 0, unfilled: 0 };
  const firstDetected = frames.findIndex((f) => f !== null);
  if (firstDetected === -1) {
    stats.missing = n;
    stats.unfilled = n;
    return { filled: [], stats };
  }

  const filled: FilledFrame[] = new Array(n);
  let i = 0;
  while (i < n) {
    const frame = frames[i];
    if (frame !== null) {
      filled[i] = { pose: frame, source: 'detected', unfilled: false };
      i++;
      continue;
    }
    let end = i;
    while (end < n && frames[end] === null) end++;
    const len = end - i;
    const before = i > 0 ? frames[i - 1] : null;
    const after = end < n ? frames[end] : null;
    stats.missing += len;

    for (let k = 0; k < len; k++) {
      if (before && after && len <= MAX_SHORT_GAP) {
        filled[i + k] = {
          pose: lerpPose(before, after, (k + 1) / (len + 1)),
          source: 'interpolated',
          unfilled: false,
        };
        stats.filled++;
      } else {
        filled[i + k] = { pose: copyPose((before ?? after)!), source: 'unfilled', unfilled: true };
        stats.unfilled++;
      }
    }
    i = end;
  }
  return { filled, stats };
}
