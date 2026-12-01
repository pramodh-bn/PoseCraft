import type { Bone } from './skeleton';
import type { PoseFrame } from './types';

export interface Vec2 { x: number; y: number; }
export interface Vec3 { x: number; y: number; z: number; }

export function sub(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function scale(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function length(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

/** Returns the unit vector, or the zero vector when the input has zero length. */
export function normalize(v: Vec3): Vec3 {
  const l = length(v);
  if (l === 0) return { x: 0, y: 0, z: 0 };
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

export function dot(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

export function boneLength(frame: PoseFrame, bone: Bone): number {
  return length(sub(frame.joints[bone.child], frame.joints[bone.parent]));
}

/** Unit direction from parent to child; the zero vector for a zero-length bone. */
export function boneDirection(frame: PoseFrame, bone: Bone): Vec3 {
  return normalize(sub(frame.joints[bone.child], frame.joints[bone.parent]));
}

const NEAR_IDENTICAL_ANGLE = 1e-6;
const NEAR_OPPOSITE_MARGIN = 0.01;
const CROSS_EPSILON = 1e-6;

/** Rodrigues rotation of v about a unit axis by angle (radians). */
function rotateAbout(v: Vec3, axis: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return add(
    add(scale(v, c), scale(cross(axis, v), s)),
    scale(axis, dot(axis, v) * (1 - c)),
  );
}

function angleBetween(a: Vec3, b: Vec3): number {
  return Math.atan2(length(cross(a, b)), dot(a, b));
}

/** True for exactly opposite and Near_Opposite direction pairs (unit inputs). */
function isOppositeLike(a: Vec3, b: Vec3): boolean {
  const angle = angleBetween(a, b);
  if (angle < NEAR_IDENTICAL_ANGLE) return false;
  return length(cross(a, b)) <= CROSS_EPSILON && dot(a, b) < 0
    ? true
    : angle >= Math.PI - NEAR_OPPOSITE_MARGIN;
}

/** Axis depending on `a` alone: normalize(cross(a, e)), e the coordinate axis with a's smallest component. */
function defaultAxis(a: Vec3): Vec3 {
  const ax = Math.abs(a.x);
  const ay = Math.abs(a.y);
  const az = Math.abs(a.z);
  let e: Vec3;
  if (ax <= ay && ax <= az) e = { x: 1, y: 0, z: 0 };
  else if (ay <= az) e = { x: 0, y: 1, z: 0 };
  else e = { x: 0, y: 0, z: 1 };
  return normalize(cross(a, e));
}

/**
 * Chooses the Rotation_Axis for one Bone at one output frame (Requirements 8.4-8.7).
 * `previousAxis` is the axis used at the previous output frame, or null at the start.
 */
export function chooseRotationAxis(a: Vec3, b: Vec3, previousAxis: Vec3 | null): Vec3 {
  const na = normalize(a);
  const nb = normalize(b);
  const angle = angleBetween(na, nb);

  if (angle >= NEAR_IDENTICAL_ANGLE && !isOppositeLike(na, nb)) {
    const crossLen = length(cross(na, nb));
    if (crossLen > CROSS_EPSILON) {
      const axis = normalize(cross(na, nb));
      return previousAxis && dot(axis, previousAxis) < 0 ? scale(axis, -1) : axis;
    }
  } else if (angle >= NEAR_IDENTICAL_ANGLE && previousAxis) {
    const perp = sub(previousAxis, scale(na, dot(previousAxis, na)));
    if (length(perp) > CROSS_EPSILON) return normalize(perp);
  }
  return defaultAxis(na);
}

/**
 * Rotates direction `a` toward `b` by weight `t` about `axis` (Requirements 8.3, 8.8, 8.9, 8.14, 8.15).
 * Exact normalize(a) at t = 0 and exact normalize(b) at t = 1; never averages a and b.
 */
export function rotateDirection(a: Vec3, b: Vec3, t: number, axis: Vec3): Vec3 {
  const na = normalize(a);
  const nb = normalize(b);
  const angle = angleBetween(na, nb);

  if (angle < NEAR_IDENTICAL_ANGLE) return nb;
  if (t === 0) return na;
  if (t === 1) return nb;

  if (!isOppositeLike(na, nb)) {
    return normalize(rotateAbout(na, axis, angle * t));
  }

  const sweep = rotateAbout(na, axis, Math.PI * t);
  const negA = scale(na, -1);
  const residualCross = cross(negA, nb);
  if (length(residualCross) <= CROSS_EPSILON) return normalize(sweep);
  const residual = angleBetween(negA, nb);
  return normalize(rotateAbout(sweep, normalize(residualCross), residual * t));
}
