import type { Vec2, Vec3 } from './geometry';
import type { JointName } from './skeleton';

export type FrameSource = 'detected' | 'interpolated' | 'unfilled';

export interface PoseFrame {
  joints: Record<JointName, Vec3>;
  hipScreen: Vec2;
}

export interface Clip {
  frames: PoseFrame[];
  /** Parallel to `frames` (same length): how each frame was obtained. */
  sources: FrameSource[];
}

export interface TransitionSettings {
  transitionStart: number;
  transitionLength: number;
  bStart: number;
}
