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
