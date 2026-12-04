import type { Landmarks } from './mediapipeJoints';

/** Raw landmarks of one detected frame: normalised image landmarks and world landmarks in metres. */
export interface FrameLandmarks { image: Landmarks; world: Landmarks; }

export interface DelegateComparison {
  /** Frames where both delegates detected a pose. */
  comparedFrames: number;
  /** Mean 2D distance in normalised image units. */
  mean2d: number;
  /** 95th percentile of the per-landmark 2D distance. */
  p95_2d: number;
  /** Mean 3D distance of world landmarks in metres. */
  meanWorld: number;
}

/** GPU_Tolerance (Requirement 47.4, design Open Question 21). */
export const GPU_TOLERANCE = { mean2d: 0.01, p95_2d: 0.03, meanWorld: 0.03 } as const;

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

/**
 * Compares the landmarks of two extraction runs of the same video, over the
 * frames where both runs detected a pose. Landmarks are compared pairwise by index.
 */
export function compareLandmarkSets(
  gpu: readonly (FrameLandmarks | null)[],
  cpu: readonly (FrameLandmarks | null)[],
): DelegateComparison {
  const d2: number[] = [];
  let worldSum = 0;
  let worldCount = 0;
  let frames = 0;
  const n = Math.min(gpu.length, cpu.length);
  for (let i = 0; i < n; i++) {
    const g = gpu[i];
    const c = cpu[i];
    if (!g || !c) continue;
    frames++;
    const ni = Math.min(g.image.length, c.image.length);
    for (let k = 0; k < ni; k++) {
      d2.push(Math.hypot(g.image[k].x - c.image[k].x, g.image[k].y - c.image[k].y));
    }
    const nw = Math.min(g.world.length, c.world.length);
    for (let k = 0; k < nw; k++) {
      worldSum += Math.hypot(
        g.world[k].x - c.world[k].x,
        g.world[k].y - c.world[k].y,
        (g.world[k].z ?? 0) - (c.world[k].z ?? 0),
      );
      worldCount++;
    }
  }
  const sorted = [...d2].sort((a, b) => a - b);
  return {
    comparedFrames: frames,
    mean2d: d2.length ? d2.reduce((s, v) => s + v, 0) / d2.length : 0,
    p95_2d: percentile(sorted, 0.95),
    meanWorld: worldCount ? worldSum / worldCount : 0,
  };
}

/** True when all three differences are within the GPU_Tolerance (0.01, 0.03, 0.03 m). */
export function withinGpuTolerance(r: DelegateComparison): boolean {
  return r.mean2d <= GPU_TOLERANCE.mean2d
    && r.p95_2d <= GPU_TOLERANCE.p95_2d
    && r.meanWorld <= GPU_TOLERANCE.meanWorld;
}
