import { SKELETON_BONES } from '../blend/skeleton';
import type { JointName } from '../blend/skeleton';
import type { PoseFrame, TransitionSettings } from '../blend/types';
import type { Vec2 } from '../blend/geometry';
import { computeDrawingScale, figureAnchor, keepInside, projectJoint } from './projection';
import type { BoneLengths, DrawingArea } from './projection';

const BONE_COLOR = '#222';
const JOINT_COLOR = '#d33';
const UNFILLED_COLOR = '#d98200';
const BACKGROUND = '#fafafa';

/** Drawing_Area for a view from its source video's pixel size (Requirement 7.10), fitted into a box. */
export function drawingAreaFor(
  videoWidth: number,
  videoHeight: number,
  maxWidthPx: number,
  maxHeightPx: number,
): DrawingArea {
  if (!(videoWidth > 0) || !(videoHeight > 0)) return { widthPx: maxWidthPx, heightPx: maxHeightPx };
  const k = Math.min(maxWidthPx / videoWidth, maxHeightPx / videoHeight);
  return { widthPx: videoWidth * k, heightPx: videoHeight * k };
}

/**
 * Projects every joint of a pose to canvas pixels (Requirement 7.11). With Follow_Camera on the pelvis
 * is anchored at the Drawing_Area centre (Requirement 7.17), else at the Hip_Screen_Position (7.18).
 */
export function projectPose(
  pose: PoseFrame,
  scale: number,
  area: DrawingArea,
  followCamera = false,
): Record<JointName, Vec2> {
  const pelvis = pose.joints.pelvis;
  const anchor = figureAnchor(pose.hipScreen, area, followCamera);
  const hip: Vec2 = { x: anchor.x / area.widthPx, y: anchor.y / area.heightPx };
  const out = {} as Record<JointName, Vec2>;
  for (const name of Object.keys(pose.joints) as JointName[]) {
    out[name] = projectJoint(pose.joints[name], pelvis, hip, scale, area);
  }
  return out;
}

/**
 * Draws one stick figure in a view, clearing the canvas first (Requirements 7.1, 7.7).
 * The scale is computed from `boneLengths` for this call; callers drawing many frames of
 * one view should pass the same `boneLengths` each time (or precompute via `viewScale`).
 * When `unfilled` is true the view is marked as an Unfilled_Frame (Requirement 5.7).
 */
export function drawStickFigure(
  ctx: CanvasRenderingContext2D,
  pose: PoseFrame,
  area: DrawingArea,
  scale: number,
  unfilled: boolean,
  followCamera: boolean,
  label?: string,
): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, area.widthPx, area.heightPx);

  const raw = projectPose(pose, scale, area, followCamera);
  const p = keepInside(raw, raw.pelvis, area);
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.strokeStyle = unfilled ? UNFILLED_COLOR : BONE_COLOR;
  ctx.setLineDash(unfilled ? [6, 4] : []);
  ctx.beginPath();
  for (const bone of SKELETON_BONES) {
    const a = p[bone.parent];
    const b = p[bone.child];
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = unfilled ? UNFILLED_COLOR : JOINT_COLOR;
  for (const name of Object.keys(p) as JointName[]) {
    ctx.beginPath();
    ctx.arc(p[name].x, p[name].y, 3, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.font = '12px sans-serif';
  ctx.textBaseline = 'top';
  if (label) {
    ctx.fillStyle = '#555';
    ctx.fillText(label, 6, 6);
  }
  if (unfilled) {
    ctx.fillStyle = UNFILLED_COLOR;
    ctx.fillText('UNFILLED FRAME', 6, label ? 22 : 6);
    ctx.strokeStyle = UNFILLED_COLOR;
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, area.widthPx - 2, area.heightPx - 2);
  }
}

/** Drawing_Scale for a view, computed once per view and reused for all frames (Requirement 7.13). */
export function viewScale(boneLengths: BoneLengths, area: DrawingArea): number {
  return computeDrawingScale(boneLengths, area);
}

/**
 * Transition_Window marker for the scrub control, as fractions of the scrub range
 * (Requirement 7.8). `timelineLength` is the Output_Timeline length. Returns null when
 * the timeline is empty. Fractions map frame index f to f / (timelineLength - 1), so the
 * marker spans the first through last frame of the window.
 */
export function transitionWindowMarker(
  settings: TransitionSettings,
  timelineLength: number,
): { startFraction: number; endFraction: number } | null {
  if (timelineLength <= 0) return null;
  const denom = Math.max(timelineLength - 1, 1);
  const first = settings.transitionStart;
  const last = settings.transitionStart + settings.transitionLength - 1;
  const clamp = (v: number) => Math.min(Math.max(v, 0), 1);
  return { startFraction: clamp(first / denom), endFraction: clamp(last / denom) };
}

/** True while the playback frame lies inside the Transition_Window (Requirement 7.8). */
export function isInTransitionWindow(frame: number, settings: TransitionSettings): boolean {
  return (
    frame >= settings.transitionStart &&
    frame < settings.transitionStart + settings.transitionLength
  );
}

/** CSS gradient that paints the Transition_Window on a range input's track (Requirement 7.8). */
export function transitionWindowGradient(
  settings: TransitionSettings,
  timelineLength: number,
  trackColor = '#ccc',
  markColor = '#4a90e2',
): string {
  const m = transitionWindowMarker(settings, timelineLength);
  if (!m) return trackColor;
  const s = (m.startFraction * 100).toFixed(3);
  const e = (m.endFraction * 100).toFixed(3);
  return `linear-gradient(to right, ${trackColor} 0%, ${trackColor} ${s}%, ${markColor} ${s}%, ${markColor} ${e}%, ${trackColor} ${e}%, ${trackColor} 100%)`;
}
