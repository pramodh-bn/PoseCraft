import type { Vec2, Vec3 } from '../blend/geometry';
import { boneLength } from '../blend/geometry';
import { SKELETON_BONES } from '../blend/skeleton';
import type { Bone } from '../blend/skeleton';
import type { Clip, FrameSource, PoseFrame } from '../blend/types';
import type { JointName } from '../blend/skeleton';

/** Aspect ratio of the view's source video (Requirement 7.10). */
export interface DrawingArea {
  widthPx: number;
  heightPx: number;
}

/** Bone lengths keyed by `${parent}>${child}`, e.g. 'pelvis>spine'. */
export type BoneLengths = Record<string, number>;

export function boneKey(bone: Bone): string {
  return `${bone.parent}>${bone.child}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median Bone_Length per Bone over the clip's 'detected' frames. A clip with none yields 0 for every bone. */
export function medianBoneLengths(clip: Clip): BoneLengths {
  const detected = clip.frames.filter((_, i) => clip.sources[i] === 'detected');
  const result: BoneLengths = {};
  for (const bone of SKELETON_BONES) {
    result[boneKey(bone)] = median(detected.map((f) => boneLength(f, bone)));
  }
  return result;
}

const SKELETON_HEIGHT_FILL = 0.6;

function len(l: BoneLengths, parent: Bone['parent'], child: Bone['child']): number {
  return l[`${parent}>${child}`] ?? 0;
}

/**
 * Pixels-per-metre scale for one view, applied to both axes: the ankle-to-head height
 * fills 60% of the Drawing_Area height (Requirements 7.12, 7.13). Returns 0 when the
 * skeleton height is not positive.
 */
export function computeDrawingScale(boneLengths: BoneLengths, area: DrawingArea): number {
  const torso =
    len(boneLengths, 'pelvis', 'spine') +
    len(boneLengths, 'spine', 'neck') +
    len(boneLengths, 'neck', 'head');
  const leftLeg =
    len(boneLengths, 'leftHip', 'leftKnee') + len(boneLengths, 'leftKnee', 'leftAnkle');
  const rightLeg =
    len(boneLengths, 'rightHip', 'rightKnee') + len(boneLengths, 'rightKnee', 'rightAnkle');
  const height = torso + Math.max(leftLeg, rightLeg);
  if (!(height > 0)) return 0;
  return (SKELETON_HEIGHT_FILL * area.heightPx) / height;
}

/** Keep_Inside_Margin: 2 percent of the Drawing_Area width and height (Requirement 7.20). */
export const KEEP_INSIDE_MARGIN_FRACTION = 0.02;

/**
 * Pixel position at which the pelvis is drawn (Requirements 7.11, 7.17, 7.18, 43.10). With Follow_Camera
 * on: the horizontal centre, and 50 percent of the height plus `hipBounce` (normalised like
 * Hip_Screen_Position, see `hipBounceOf`; default 0, so existing callers keep their result).
 * Else the Hip_Screen_Position times the Drawing_Area.
 */
export function figureAnchor(
  hipScreen: Vec2,
  area: DrawingArea,
  followCamera: boolean,
  hipBounce = 0,
): Vec2 {
  return followCamera
    ? { x: area.widthPx / 2, y: area.heightPx * (0.5 + hipBounce) }
    : { x: hipScreen.x * area.widthPx, y: hipScreen.y * area.heightPx };
}

/**
 * Median_Hip_Y of a view (Requirement 43.13): the median of the normalised Hip_Screen_Position y over
 * the frames that are not 'unfilled'. 0.5 when there is no such frame. Compute once per view, not per frame.
 */
export function medianHipY(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
): number {
  const ys: number[] = [];
  for (let i = 0; i < frames.length; i++) {
    if (sources[i] !== 'unfilled') ys.push(frames[i].hipScreen.y);
  }
  return ys.length === 0 ? 0.5 : median(ys);
}

/** Hip_Bounce of a frame: its hip y minus the view's Median_Hip_Y, as a fraction of the area height. */
export function hipBounceOf(pose: PoseFrame, medianY: number): number {
  return pose.hipScreen.y - medianY;
}

/** Depth_Range of the Smoothed_Depth in metres: plus or minus this value around the pelvis (43.16). */
export const DEPTH_RANGE_M = 0.5;
/** Frames in the Smoothed_Depth window, centred on the drawn frame. */
export const DEPTH_WINDOW = 5;
/** Depth_Thickness_Range: the line-width multiplier runs from 1.0 (nearest) to this (furthest). */
export const DEPTH_MIN_WIDTH_MUL = 0.6;
/** Depth_Darkening_Range: the darkening runs from 0 (nearest) to this (furthest). */
export const DEPTH_MAX_DARKEN = 0.4;
/** Max_Depth_Cue_Step: the largest change of a Bone's width multiplier between two frames. */
export const MAX_DEPTH_CUE_STEP = 0.1;

/** Depth_Cue of one frame, shared by the Stick, Frankenstein and Skeleton renderers (Requirement 43.9). */
export interface DepthCue {
  /** Painter's order, furthest first, so nearer Bones are drawn last and on top. */
  order: Bone[];
  /** Line-width multiplier by `boneKey`, 1.0 (nearest) to 0.6 (furthest). */
  widthMul: Record<string, number>;
  /** Darkening by `boneKey`, 0 (nearest) to 0.4 (furthest). */
  darken: Record<string, number>;
}

/**
 * Smoothed_Depth of a joint at frame `i` (Requirements 43.16, 43.17): the world z of the joint minus
 * the pelvis z, averaged over the 5 frames centred on `i` (fewer at the ends of the view). 'unfilled'
 * frames are left out and the rest averaged; 0 when none is left. Clamped to plus or minus 0.5 m.
 * Reads only z.
 */
export function smoothedDepth(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  i: number,
  joint: JointName,
): number {
  const half = (DEPTH_WINDOW - 1) / 2;
  let sum = 0;
  let n = 0;
  for (let k = Math.max(0, i - half); k <= Math.min(frames.length - 1, i + half); k++) {
    if (sources[k] === 'unfilled') continue;
    sum += frames[k].joints[joint].z - frames[k].joints.pelvis.z;
    n++;
  }
  if (n === 0) return 0;
  return Math.min(DEPTH_RANGE_M, Math.max(-DEPTH_RANGE_M, sum / n));
}

/**
 * Depth_Cue for frame `i` of one view (Requirement 43.9). Bone depth is the mean Smoothed_Depth of its
 * two joints. World z follows the MediaPipe convention checked on public/samples/b.json: a smaller z is
 * nearer the camera, so t = 0 is the nearest Bone and t = 1 the furthest. Sorting is stable, so ties keep
 * the SKELETON_BONES order. When `previous` is given (continuous playback), each width multiplier moves
 * by at most MAX_DEPTH_CUE_STEP from it; a scrub or jump passes none, which keeps the result a pure
 * function of the frames and `i`. `darken` follows the width multiplier, so the two always agree.
 */
export function computeDepthCue(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  i: number,
  previous?: DepthCue,
): DepthCue {
  return depthCueFrom((j) => smoothedDepth(frames, sources, i, j), previous);
}

/**
 * Depth_Cue at a fractional position (Requirement 49.9): the Smoothed_Depth of frames floor(position) and
 * the next frame is lerped by the fraction before ordering and sizing, so widths and darkening do not step
 * at a frame boundary. At an integer position it equals `computeDepthCue` for that frame.
 */
export function computeDepthCueAt(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  position: number,
  previous?: DepthCue,
): DepthCue {
  const last = Math.max(frames.length - 1, 0);
  const p = Number.isFinite(position) ? Math.min(Math.max(position, 0), last) : 0;
  const i0 = Math.min(Math.floor(p), last);
  const i1 = Math.min(i0 + 1, last);
  const t = p - i0;
  if (t === 0 || i1 === i0) return computeDepthCue(frames, sources, i0, previous);
  return depthCueFrom((j) => {
    const d0 = smoothedDepth(frames, sources, i0, j);
    const d1 = smoothedDepth(frames, sources, i1, j);
    return d0 + (d1 - d0) * t;
  }, previous);
}

function depthCueFrom(
  smoothed: (joint: JointName) => number,
  previous?: DepthCue,
): DepthCue {
  const depthOf = new Map<JointName, number>();
  const jointDepth = (j: JointName): number => {
    let d = depthOf.get(j);
    if (d === undefined) {
      d = smoothed(j);
      depthOf.set(j, d);
    }
    return d;
  };
  const entries = SKELETON_BONES.map((bone, index) => ({
    bone,
    index,
    depth: (jointDepth(bone.parent) + jointDepth(bone.child)) / 2,
  }));
  entries.sort((a, b) => b.depth - a.depth || a.index - b.index);
  const widthMul: Record<string, number> = {};
  const darken: Record<string, number> = {};
  for (const e of entries) {
    const key = boneKey(e.bone);
    const t = Math.min(1, Math.max(0, (e.depth + DEPTH_RANGE_M) / (2 * DEPTH_RANGE_M)));
    let w = 1 - (1 - DEPTH_MIN_WIDTH_MUL) * t;
    const prev = previous?.widthMul[key];
    if (prev !== undefined) w = Math.min(prev + MAX_DEPTH_CUE_STEP, Math.max(prev - MAX_DEPTH_CUE_STEP, w));
    widthMul[key] = w;
    darken[key] = (1 - w) * (DEPTH_MAX_DARKEN / (1 - DEPTH_MIN_WIDTH_MUL));
  }
  return { order: entries.map((e) => e.bone), widthMul, darken };
}

/** Frames in the facing window, centred on the drawn frame (same size as the depth window). */
export const FACING_WINDOW = 5;
/** The facing turns to 'away' when the smoothed score falls below this. */
export const FACING_AWAY_BELOW = -0.3;
/** The facing turns back to 'toward' when the smoothed score rises above this (hysteresis). */
export const FACING_TOWARD_ABOVE = 0.1;
/** Frames replayed before the drawn frame so the hysteresis state is a pure function of the frames. */
const FACING_REPLAY = 45;
/** Metres of nose offset from the mid-shoulder z that count as a full facing vote. */
const FACING_NOSE_M = 0.12;

/** Which way a figure faces relative to the camera, as an optional cue for the Skeleton_Figure. */
export interface Facing {
  /** Smoothed score: +1 front to the camera, -1 back to the camera, about 0 side-on. */
  score: number;
  /** True while the back is toward the camera. */
  away: boolean;
}

/**
 * Facing score of one pose, from -1 (back to the camera) to +1 (front to the camera). Uses world x and z
 * only. Smaller z is nearer the camera. The shoulder line (left to right) of a figure that faces the camera
 * points toward negative x, so its facing is the negated x share of the line in the x-z plane; the hip line
 * gives the same vote with less weight. The nose z against the mid-shoulder z is a third vote: a nose
 * nearer the camera than the shoulders means the face is toward it.
 */
export function facingScoreOf(pose: PoseFrame): number {
  const j = pose.joints;
  const lineVote = (l: Vec3, r: Vec3): number => {
    const dx = r.x - l.x;
    const dz = r.z - l.z;
    const h = Math.hypot(dx, dz);
    return h > 1e-6 ? -dx / h : 0;
  };
  const shoulders = lineVote(j.leftShoulder, j.rightShoulder);
  const hips = lineVote(j.leftHip, j.rightHip);
  const midShoulderZ = (j.leftShoulder.z + j.rightShoulder.z) / 2;
  const nose = Math.min(1, Math.max(-1, (midShoulderZ - j.head.z) / FACING_NOSE_M));
  return 0.5 * shoulders + 0.25 * hips + 0.25 * nose;
}

/** Mean facing score over the 5 frames centred on `i`; 'unfilled' frames are left out. Null when none is left. */
function smoothedFacingScore(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  i: number,
): number | null {
  const half = (FACING_WINDOW - 1) / 2;
  let sum = 0;
  let n = 0;
  for (let k = Math.max(0, i - half); k <= Math.min(frames.length - 1, i + half); k++) {
    if (sources[k] === 'unfilled') continue;
    sum += facingScoreOf(frames[k]);
    n++;
  }
  return n === 0 ? null : sum / n;
}

/**
 * Facing of frame `i` of one view: the smoothed score with hysteresis, so a figure that is side-on does not
 * flicker between front and back. It flips to 'away' below FACING_AWAY_BELOW and back above
 * FACING_TOWARD_ABOVE, and holds in between. The state is replayed from up to 45 frames earlier, so the
 * result is a pure function of the frames and `i` and a scrub gives the same answer as playback.
 */
export function computeFacing(
  frames: readonly PoseFrame[],
  sources: readonly FrameSource[],
  i: number,
): Facing {
  let away = false;
  let score = 0;
  for (let k = Math.max(0, i - FACING_REPLAY); k <= i; k++) {
    const s = smoothedFacingScore(frames, sources, k);
    if (s === null) continue;
    score = s;
    if (s < FACING_AWAY_BELOW) away = true;
    else if (s > FACING_TOWARD_ABOVE) away = false;
  }
  return { score, away };
}

/** Mixes a `#rgb` or `#rrggbb` colour toward black by `amount` (0 to 1), as `rgb(r, g, b)`. */
export function darkenColor(hex: string, amount: number): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const k = 1 - Math.min(1, Math.max(0, amount));
  const ch = (o: number) => Math.round(parseInt(full.slice(o, o + 2), 16) * k);
  return `rgb(${ch(0)}, ${ch(2)}, ${ch(4)})`;
}

/**
 * View-layer keep-inside: if the points' bounding box is larger than the area (minus margin),
 * shrinks them about `anchor` just enough to fit; then translates all points by the smallest
 * shift that places them inside [margin, size - margin] on each axis, where the margin is
 * KEEP_INSIDE_MARGIN_FRACTION of the area width / height. Points already inside
 * are returned unchanged.
 */
export function keepInside<K extends string>(
  points: Record<K, Vec2>,
  anchor: Vec2,
  area: DrawingArea,
): Record<K, Vec2> {
  const marginX = KEEP_INSIDE_MARGIN_FRACTION * area.widthPx;
  const marginY = KEEP_INSIDE_MARGIN_FRACTION * area.heightPx;
  const keys = Object.keys(points) as K[];
  if (keys.length === 0) return points;
  const bounds = (pts: Record<K, Vec2>) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const k of keys) {
      const { x, y } = pts[k];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, minY, maxX, maxY };
  };
  let b = bounds(points);
  const availW = Math.max(area.widthPx - 2 * marginX, 1);
  const availH = Math.max(area.heightPx - 2 * marginY, 1);
  const f = Math.min(1, availW / Math.max(b.maxX - b.minX, 1e-9), availH / Math.max(b.maxY - b.minY, 1e-9));
  let pts = points;
  if (f < 1) {
    pts = {} as Record<K, Vec2>;
    for (const k of keys) {
      pts[k] = { x: anchor.x + (points[k].x - anchor.x) * f, y: anchor.y + (points[k].y - anchor.y) * f };
    }
    b = bounds(pts);
  }
  const shift = (min: number, max: number, size: number, margin: number): number =>
    min < margin ? margin - min : max > size - margin ? size - margin - max : 0;
  const dx = shift(b.minX, b.maxX, area.widthPx, marginX);
  const dy = shift(b.minY, b.maxY, area.heightPx, marginY);
  if (f >= 1 && dx === 0 && dy === 0) return points;
  const out = {} as Record<K, Vec2>;
  for (const k of keys) out[k] = { x: pts[k].x + dx, y: pts[k].y + dy };
  return out;
}

/**
 * Projects a joint to canvas pixels: normalised hip position times the area size, plus the
 * pelvis-relative offset times the scale. No vertical flip (Requirements 7.11, 7.14).
 */
export function projectJoint(
  joint: Vec3,
  pelvis: Vec3,
  hipScreen: Vec2,
  scale: number,
  area: DrawingArea,
): Vec2 {
  return {
    x: hipScreen.x * area.widthPx + (joint.x - pelvis.x) * scale,
    y: hipScreen.y * area.heightPx + (joint.y - pelvis.y) * scale,
  };
}
