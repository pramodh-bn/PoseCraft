import type { Vec2, Vec3 } from '../blend/geometry';
import { boneLength } from '../blend/geometry';
import { SKELETON_BONES } from '../blend/skeleton';
import type { Bone } from '../blend/skeleton';
import type { Clip } from '../blend/types';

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
 * Pixel position at which the pelvis is drawn (Requirements 7.11, 7.17, 7.18): the centre of the
 * Drawing_Area with Follow_Camera on, else the Hip_Screen_Position times the Drawing_Area.
 */
export function figureAnchor(hipScreen: Vec2, area: DrawingArea, followCamera: boolean): Vec2 {
  return followCamera
    ? { x: area.widthPx / 2, y: area.heightPx * 0.5 }
    : { x: hipScreen.x * area.widthPx, y: hipScreen.y * area.heightPx };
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
