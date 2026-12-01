import type { Vec2, Vec3 } from '../blend/geometry';
import type { JointName } from '../blend/skeleton';
import type { PoseFrame } from '../blend/types';

/** One MediaPipe landmark; `z` is optional because Image_Landmarks are used in 2D. */
export interface Landmark { x: number; y: number; z?: number; }
export type Landmarks = readonly Landmark[];

export const LEFT_HIP_INDEX = 23;
export const RIGHT_HIP_INDEX = 24;
export const LEFT_SHOULDER_INDEX = 11;
export const RIGHT_SHOULDER_INDEX = 12;
export const NOSE_INDEX = 0;

/** Joints copied directly from a MediaPipe landmark index (Requirements 6.4, 6.5). */
export const DIRECT_LANDMARK_INDEX: Partial<Record<JointName, number>> = {
  head: NOSE_INDEX,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftToe: 31,
  rightToe: 32,
};

const LANDMARK_COUNT = 33;

function toVec3(l: Landmark): Vec3 {
  return { x: l.x, y: l.y, z: l.z ?? 0 };
}

function midpoint(a: Vec3, b: Vec3): Vec3 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 };
}

function at(lm: Landmarks, index: number): Vec3 {
  const l = lm[index];
  if (!l) throw new Error(`Missing pose landmark ${index} (expected ${LANDMARK_COUNT} landmarks)`);
  return toVec3(l);
}

/** Midpoint of left and right hip (Requirement 6.1). */
export function derivePelvis(lm: Landmarks): Vec3 {
  return midpoint(at(lm, LEFT_HIP_INDEX), at(lm, RIGHT_HIP_INDEX));
}

/** Midpoint of left and right shoulder (Requirement 6.2). */
export function deriveNeck(lm: Landmarks): Vec3 {
  return midpoint(at(lm, LEFT_SHOULDER_INDEX), at(lm, RIGHT_SHOULDER_INDEX));
}

/** Halfway between pelvis and neck (Requirement 6.3). */
export function deriveSpine(pelvis: Vec3, neck: Vec3): Vec3 {
  return midpoint(pelvis, neck);
}

/** The nose landmark, kept as-is. */
export function deriveHead(lm: Landmarks): Vec3 {
  return at(lm, NOSE_INDEX);
}

/** Midpoint of the image-space left and right hips, normalised 0..1 (Requirement 6.7). */
export function hipScreenPosition(image: Landmarks): Vec2 {
  const l = at(image, LEFT_HIP_INDEX);
  const r = at(image, RIGHT_HIP_INDEX);
  return { x: (l.x + r.x) / 2, y: (l.y + r.y) / 2 };
}

/**
 * Builds a PoseFrame: joints from World_Landmarks (Requirement 6.8),
 * hipScreen from Image_Landmarks (Requirement 6.7).
 */
export function buildPoseFrame(world: Landmarks, image: Landmarks): PoseFrame {
  const pelvis = derivePelvis(world);
  const neck = deriveNeck(world);
  const spine = deriveSpine(pelvis, neck);

  const joints = { pelvis, spine, neck } as Record<JointName, Vec3>;
  for (const [name, index] of Object.entries(DIRECT_LANDMARK_INDEX) as [JointName, number][]) {
    joints[name] = at(world, index);
  }

  return { joints, hipScreen: hipScreenPosition(image) };
}
