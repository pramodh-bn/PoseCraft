import { SKELETON_BONES } from '../blend/skeleton';
import type { Bone, JointName } from '../blend/skeleton';
import type { PoseFrame } from '../blend/types';
import type { Vec2 } from '../blend/geometry';
import { projectPose } from './canvasView';
import type { FigureExtras } from './canvasView';
import { boneKey, keepInside } from './projection';
import type { DrawingArea } from './projection';

/**
 * Patchwork "Frankenstein" figure (Requirements 24, 25). Drawn from the same projected joints as the
 * stick figure: `projectPose` and `keepInside` are used unchanged, and the caller passes the same
 * `scale` it gets from `viewScale`, so Follow_Camera, Drawing_Scale and Keep_Inside_Margin match.
 *
 * Original design: abstract fabric patches, round head split by a side seam, button eyes. No flat
 * head top, no neck bolts, no green skin, no scars (Requirement 25).
 */

export type LimbSide = 'left' | 'right' | 'center';
export type PatchPattern = 'hatch-forward' | 'hatch-back' | 'dots';

export interface PatchStyle {
  fill: string;
  stitchColor: string;
  pattern: PatchPattern;
  /** Colour of the hatch lines or dots drawn over `fill`. */
  patternColor: string;
}

interface Fabric {
  fill: string;
  patternColor: string;
  stitchColor: string;
}

const THREAD_LIGHT = '#f6efdc';
const THREAD_DARK = '#2b2230';
const OUTLINE = '#2b2230';
const BACKGROUND = '#fafafa';
const UNFILLED_COLOR = '#d98200';

// Three disjoint abstract palettes, so a left panel never looks like a right panel.
const LEFT_FABRICS: readonly Fabric[] = [
  { fill: '#d9a521', patternColor: '#a5760d', stitchColor: THREAD_DARK },
  { fill: '#c0562f', patternColor: '#8f3a1c', stitchColor: THREAD_LIGHT },
  { fill: '#e29bb0', patternColor: '#b96a84', stitchColor: THREAD_DARK },
  { fill: '#8e5aa8', patternColor: '#6a3a82', stitchColor: THREAD_LIGHT },
];
const RIGHT_FABRICS: readonly Fabric[] = [
  { fill: '#3f86a8', patternColor: '#27607d', stitchColor: THREAD_LIGHT },
  { fill: '#7f9fd6', patternColor: '#5774ad', stitchColor: THREAD_DARK },
  { fill: '#e6dcb4', patternColor: '#bfb283', stitchColor: THREAD_DARK },
  { fill: '#4d5aa3', patternColor: '#333f80', stitchColor: THREAD_LIGHT },
];
const CENTER_FABRICS: readonly Fabric[] = [
  { fill: '#cbb79a', patternColor: '#a38e6f', stitchColor: THREAD_DARK },
  { fill: '#8b8279', patternColor: '#645d56', stitchColor: THREAD_LIGHT },
  { fill: '#d7d0c4', patternColor: '#aaa293', stitchColor: THREAD_DARK },
];

const PATTERN_FOR_SIDE: Record<LimbSide, PatchPattern> = {
  left: 'hatch-forward',
  right: 'hatch-back',
  center: 'dots',
};

/** FNV-1a, so the same text always gives the same number. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** Deterministic style for a Bone and side: depends only on the Bone key and side (Requirement 24.3). */
export function patchStyleFor(bone: Bone, side: LimbSide): PatchStyle {
  const palette = side === 'left' ? LEFT_FABRICS : side === 'right' ? RIGHT_FABRICS : CENTER_FABRICS;
  const fabric = palette[hash(`${boneKey(bone)}|${side}`) % palette.length];
  return {
    fill: fabric.fill,
    stitchColor: fabric.stitchColor,
    pattern: PATTERN_FOR_SIDE[side],
    patternColor: fabric.patternColor,
  };
}

/** Side of a Bone from its joint names; the pelvis, spine, neck and head chain is centre. */
export function limbSideOf(bone: Bone): LimbSide {
  for (const name of [bone.child, bone.parent]) {
    if (name.startsWith('left')) return 'left';
    if (name.startsWith('right')) return 'right';
  }
  return 'center';
}

// Half-width of each panel in metres of body size; multiplied by the Drawing_Scale.
const HALF_WIDTH_M: Record<string, number> = {
  'pelvis>spine': 0.085,
  'spine>neck': 0.085,
  'neck>head': 0.035,
  'neck>leftShoulder': 0.045,
  'neck>rightShoulder': 0.045,
  'pelvis>leftHip': 0.06,
  'pelvis>rightHip': 0.06,
};
const DEFAULT_HALF_WIDTH_M = 0.045;
const FOOT_HALF_WIDTH_M = 0.028;
const MIN_HALF_WIDTH_PX = 3;
const HEAD_RX_M = 0.085;
const HEAD_RY_M = 0.105;

function halfWidthPx(bone: Bone, scale: number): number {
  const key = boneKey(bone);
  const isFoot = bone.child.endsWith('Heel') || bone.child.endsWith('Toe');
  const m = HALF_WIDTH_M[key] ?? (isFoot ? FOOT_HALF_WIDTH_M : DEFAULT_HALF_WIDTH_M);
  return Math.max(m * scale, MIN_HALF_WIDTH_PX);
}

const JOINT_DEGREE: Record<string, number> = (() => {
  const d: Record<string, number> = {};
  for (const b of SKELETON_BONES) {
    d[b.parent] = (d[b.parent] ?? 0) + 1;
    d[b.child] = (d[b.child] ?? 0) + 1;
  }
  return d;
})();

interface Frame2 {
  a: Vec2;
  b: Vec2;
  u: Vec2;
  n: Vec2;
  length: number;
}

function frameOf(a: Vec2, b: Vec2): Frame2 | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!(length > 0.5)) return null;
  const u = { x: dx / length, y: dy / length };
  return { a, b, u, n: { x: -u.y, y: u.x }, length };
}

function add(p: Vec2, d: Vec2, s: number): Vec2 {
  return { x: p.x + d.x * s, y: p.y + d.y * s };
}

function tracePanel(ctx: CanvasRenderingContext2D, f: Frame2, hw0: number, hw1: number): void {
  const p1 = add(f.a, f.n, hw0);
  const p2 = add(f.b, f.n, hw1);
  const p3 = add(f.b, f.n, -hw1);
  const p4 = add(f.a, f.n, -hw0);
  ctx.beginPath();
  ctx.moveTo(p1.x, p1.y);
  ctx.lineTo(p2.x, p2.y);
  ctx.lineTo(p3.x, p3.y);
  ctx.lineTo(p4.x, p4.y);
  ctx.closePath();
}

/** Fabric pattern in the panel's own frame, so it travels with the limb and never swims or flickers. */
function paintPattern(
  ctx: CanvasRenderingContext2D,
  style: PatchStyle,
  origin: Vec2,
  u: Vec2,
  n: Vec2,
  reach: number,
): void {
  ctx.strokeStyle = style.patternColor;
  ctx.fillStyle = style.patternColor;
  if (style.pattern === 'dots') {
    const step = 8;
    for (let i = -reach; i <= reach; i += step) {
      for (let j = -reach; j <= reach; j += step) {
        const x = origin.x + u.x * i + n.x * j;
        const y = origin.y + u.y * i + n.y * j;
        ctx.beginPath();
        ctx.arc(x, y, 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }
  const sign = style.pattern === 'hatch-forward' ? 1 : -1;
  const dir = { x: (u.x + sign * n.x) * Math.SQRT1_2, y: (u.y + sign * n.y) * Math.SQRT1_2 };
  const nor = { x: -dir.y, y: dir.x };
  const step = style.pattern === 'hatch-forward' ? 5 : 8;
  ctx.lineWidth = style.pattern === 'hatch-forward' ? 1.2 : 2;
  ctx.beginPath();
  for (let t = -reach; t <= reach; t += step) {
    const c = add(origin, nor, t);
    const s = add(c, dir, -reach);
    const e = add(c, dir, reach);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
  }
  ctx.stroke();
}

function paintTint(ctx: CanvasRenderingContext2D, source: 'A' | 'B', reach: number, c: Vec2): void {
  ctx.fillStyle = source === 'A' ? 'rgba(40, 110, 220, 0.28)' : 'rgba(235, 120, 30, 0.28)';
  ctx.fillRect(c.x - reach, c.y - reach, reach * 2, reach * 2);
}

/** A seam line across a panel with a row of stitches crossing it (Requirement 24.2). */
function drawSeam(
  ctx: CanvasRenderingContext2D,
  centre: Vec2,
  u: Vec2,
  n: Vec2,
  hw: number,
  thread: string,
): void {
  const a = add(centre, n, -hw);
  const b = add(centre, n, hw);
  ctx.setLineDash([]);
  ctx.lineCap = 'butt';
  ctx.strokeStyle = 'rgba(43, 34, 48, 0.75)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  const stitches = 5;
  ctx.strokeStyle = thread;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = 0; i < stitches; i++) {
    const t = ((i + 0.5) / stitches) * 2 - 1;
    const c = add(centre, n, t * hw * 0.85);
    const s = add(add(c, u, -3.5), n, -1);
    const e = add(add(c, u, 3.5), n, 1);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
  }
  ctx.stroke();
}

/** Round head in two mismatched half patches with a stitched side seam and two button eyes. */
function drawHead(
  ctx: CanvasRenderingContext2D,
  neck: Vec2,
  head: Vec2,
  scale: number,
  tint: 'A' | 'B' | null,
  darken = 0,
): void {
  const f = frameOf(neck, head);
  const u = f ? f.u : { x: 0, y: -1 };
  const n = f ? f.n : { x: 1, y: 0 };
  const rx = Math.max(HEAD_RX_M * scale, 8);
  const ry = Math.max(HEAD_RY_M * scale, 9);
  const centre = add(head, u, ry * 0.25);
  const neckBone: Bone = { parent: 'neck', child: 'head' };
  const rotation = Math.atan2(u.y, u.x) - Math.PI / 2; // the ry axis points along the bone direction

  const halves: [number, LimbSide][] = [
    [-1, 'left'],
    [1, 'right'],
  ];
  for (const [dirSign, side] of halves) {
    const style = patchStyleFor(neckBone, side);
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(centre.x, centre.y, rx, ry, rotation, 0, Math.PI * 2);
    ctx.clip();
    // Half plane on one side of the seam.
    const far = Math.max(rx, ry) * 2;
    const o = centre;
    const p1 = add(o, u, far);
    const p2 = add(add(o, u, far), n, dirSign * far);
    const p3 = add(add(o, u, -far), n, dirSign * far);
    const p4 = add(o, u, -far);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.lineTo(p4.x, p4.y);
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = style.fill;
    ctx.fillRect(centre.x - far, centre.y - far, far * 2, far * 2);
    paintPattern(ctx, style, centre, u, n, far);
    if (tint) paintTint(ctx, tint, far, centre);
    ctx.restore();
  }
  if (darken > 0) {
    ctx.fillStyle = `rgba(0, 0, 0, ${darken})`;
    ctx.beginPath();
    ctx.ellipse(centre.x, centre.y, rx, ry, rotation, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.setLineDash([]);
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(centre.x, centre.y, rx, ry, rotation, 0, Math.PI * 2);
  ctx.stroke();

  // Side seam running along the head axis, with stitches across it.
  const seamHalf = ry;
  const a = add(centre, u, -seamHalf);
  const b = add(centre, u, seamHalf);
  ctx.strokeStyle = 'rgba(43, 34, 48, 0.75)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.strokeStyle = THREAD_LIGHT;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const t = ((i + 0.5) / 6) * 2 - 1;
    const c = add(centre, u, t * seamHalf * 0.82);
    const s = add(add(c, n, -3.5), u, -1);
    const e = add(add(c, n, 3.5), u, 1);
    ctx.moveTo(s.x, s.y);
    ctx.lineTo(e.x, e.y);
  }
  ctx.stroke();

  // Two button eyes, one on each half, each in a different colour.
  const eyeAxis = add(centre, u, ry * 0.15);
  const eyeR = Math.max(rx * 0.17, 2.2);
  const eyes: [number, string][] = [
    [-1, '#f2d16b'],
    [1, '#f4f1e8'],
  ];
  for (const [s, colour] of eyes) {
    const e = add(eyeAxis, n, s * rx * 0.5);
    ctx.fillStyle = colour;
    ctx.strokeStyle = OUTLINE;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(e.x, e.y, eyeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(e.x - eyeR * 0.5, e.y - eyeR * 0.5);
    ctx.lineTo(e.x + eyeR * 0.5, e.y + eyeR * 0.5);
    ctx.moveTo(e.x + eyeR * 0.5, e.y - eyeR * 0.5);
    ctx.lineTo(e.x - eyeR * 0.5, e.y + eyeR * 0.5);
    ctx.stroke();
  }
}

/**
 * Draws one patchwork figure in a view, clearing the canvas first. Same arguments as `drawStickFigure`
 * plus `blendWeight`, passed only for the blend view inside the Transition_Window: each Bone is then
 * tinted as Clip A when the weight is below 0.5 and as Clip B otherwise (Requirement 24.7).
 */
export function drawFrankensteinFigure(
  ctx: CanvasRenderingContext2D,
  pose: PoseFrame,
  area: DrawingArea,
  scale: number,
  unfilled: boolean,
  followCamera: boolean,
  blendWeight?: number,
  label?: string,
  extras: FigureExtras = {},
): void {
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = BACKGROUND;
  ctx.fillRect(0, 0, area.widthPx, area.heightPx);

  const raw = projectPose(pose, scale, area, followCamera, extras.hipBounce ?? 0);
  const base = keepInside(raw, raw.pelvis, area);

  // Pad keepInside with the panel and head extents so the drawn shapes, not just the joints, stay inside.
  const padded: Record<string, Vec2> = { ...base };
  const grow = (key: string, p: Vec2, r: number): void => {
    padded[`${key}:l`] = { x: p.x - r, y: p.y };
    padded[`${key}:r`] = { x: p.x + r, y: p.y };
    padded[`${key}:t`] = { x: p.x, y: p.y - r };
    padded[`${key}:b`] = { x: p.x, y: p.y + r };
  };
  for (const bone of SKELETON_BONES) {
    const r = halfWidthPx(bone, scale) + 2;
    grow(`${bone.parent}>${bone.child}:p`, base[bone.parent], r);
    grow(`${bone.parent}>${bone.child}:c`, base[bone.child], r);
  }
  const headReach = Math.max(HEAD_RX_M, HEAD_RY_M) * scale * 1.35 + 3;
  grow('head-shape', base.head, Math.max(headReach, 12));
  const fitted = keepInside(padded, base.pelvis, area);
  const p = {} as Record<JointName, Vec2>;
  for (const name of Object.keys(base) as JointName[]) p[name] = fitted[name];

  const tint: 'A' | 'B' | null = blendWeight === undefined ? null : blendWeight < 0.5 ? 'A' : 'B';

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, area.widthPx, area.heightPx);
  ctx.clip();
  ctx.lineJoin = 'round';
  if (unfilled) ctx.globalAlpha = 0.55;

  const depth = extras.depth;
  const widthMulOf = (bone: Bone): number => depth?.widthMul[boneKey(bone)] ?? 1;
  const darkenOf = (bone: Bone): number => depth?.darken[boneKey(bone)] ?? 0;

  const drawPanel = (bone: Bone): void => {
    const f = frameOf(p[bone.parent], p[bone.child]);
    if (!f) return;
    const side = limbSideOf(bone);
    const style = patchStyleFor(bone, side);
    const hw0 = halfWidthPx(bone, scale) * widthMulOf(bone);
    const torso = side === 'center';
    const hw1 = torso ? hw0 : hw0 * 0.85;
    ctx.save();
    tracePanel(ctx, f, hw0, hw1);
    ctx.clip();
    ctx.fillStyle = style.fill;
    ctx.fillRect(f.a.x - f.length - hw0, f.a.y - f.length - hw0, (f.length + hw0) * 2, (f.length + hw0) * 2);
    paintPattern(ctx, style, f.a, f.u, f.n, f.length + hw0 * 2);
    if (tint) paintTint(ctx, tint, f.length + hw0 * 2, f.a);
    const dark = darkenOf(bone);
    if (dark > 0) {
      ctx.fillStyle = `rgba(0, 0, 0, ${dark})`;
      ctx.fillRect(f.a.x - f.length - hw0, f.a.y - f.length - hw0, (f.length + hw0) * 2, (f.length + hw0) * 2);
    }
    ctx.restore();
    tracePanel(ctx, f, hw0, hw1);
    ctx.strokeStyle = unfilled ? UNFILLED_COLOR : OUTLINE;
    ctx.lineWidth = 2;
    if (unfilled) ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // Seams and stitches: at every joint, or a stitched cap at an end joint.
  const drawBoneSeams = (bone: Bone): void => {
    const f = frameOf(p[bone.parent], p[bone.child]);
    if (!f) return;
    const style = patchStyleFor(bone, limbSideOf(bone));
    const hw0 = halfWidthPx(bone, scale) * widthMulOf(bone);
    const hw1 = limbSideOf(bone) === 'center' ? hw0 : hw0 * 0.85;
    const ends: [Vec2, JointName, number, number][] = [
      [f.a, bone.parent, hw0, 1],
      [f.b, bone.child, hw1, -1],
    ];
    for (const [pos, joint, hw, inward] of ends) {
      const isCap = (JOINT_DEGREE[joint] ?? 0) < 2;
      const inset = isCap ? Math.min(4, f.length * 0.2) : 0;
      const centre = add(pos, f.u, inset * inward);
      drawSeam(ctx, centre, f.u, f.n, hw, style.stitchColor);
    }
  };

  if (!depth) {
    // No Depth_Cue: all panels, then all seams on top, then the head.
    for (const bone of SKELETON_BONES) drawPanel(bone);
    for (const bone of SKELETON_BONES) drawBoneSeams(bone);
    drawHead(ctx, p.neck, p.head, scale, tint);
  } else {
    // Depth_Cue (43.9): furthest Bone first, each with its seams. The head goes with the neck>head Bone.
    for (const bone of depth.order) {
      drawPanel(bone);
      drawBoneSeams(bone);
      if (bone.parent === 'neck' && bone.child === 'head') {
        drawHead(ctx, p.neck, p.head, scale, tint, darkenOf(bone));
      }
    }
  }
  ctx.restore();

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
