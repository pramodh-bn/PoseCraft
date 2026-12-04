import { SKELETON_BONES } from '../blend/skeleton';
import type { Bone, JointName } from '../blend/skeleton';
import type { PoseFrame } from '../blend/types';
import type { Vec2 } from '../blend/geometry';
import { projectPose } from './canvasView';
import type { FigureExtras } from './canvasView';
import { boneKey, darkenColor, keepInside } from './projection';
import type { DrawingArea } from './projection';

/**
 * Anatomical "Skeleton" figure (Requirement 43.1 to 43.3, 43.8). Drawn only from the projected joints of
 * `projectPose`, after `keepInside`, with Canvas 2D paths. No image asset and no pose data of its own.
 *
 * Original, generic design decisions (restated in the M2 Show_Me_Check):
 *  - every shape is built from plain geometry (ellipses, Bezier curves, rounded blocks) in code;
 *  - a realistic open-jaw human skull with an upper and a lower row of square teeth, round eye sockets
 *    and a heart-shaped nasal opening, with no stylised grin, no top hat, no flames and no costume;
 *  - bone-white fill with a dark outline, the same for every part, with no character colours or markings.
 */

const BONE_FILL = '#ece6d6';
const BONE_OUTLINE = '#2b2620';
const TOOTH_FILL = '#f6f2e6';
const SOCKET_FILL = '#17120f';
const BACKGROUND = '#fafafa';
const UNFILLED_COLOR = '#d98200';
const TINT_A = '#6fa3e8';
const TINT_B = '#f0a060';
/** Share of the tint colour mixed into the bone fill in the blend view: subtle, so the bones stay bone-white. */
const TINT_AMOUNT = 0.3;

const VERTEBRA_COUNT = 12;
const RIB_PAIRS = 7;
const CERVICAL_COUNT = 3;

// Sizes in metres of body size; multiplied by the Drawing_Scale. Minimum pixel sizes keep thin parts readable.
const SKULL_R_M = 0.084;
const SKULL_JAW_BOTTOM = 1.9; // in skull radii below the skull centre
const PELVIS_MIN_HALF_M = 0.05;

interface Style {
  fill: string;
  /** Tooth colour: the bone fill, a little lighter. */
  tooth: string;
  outline: string;
  /** Half the outline width in px. */
  ow: number;
  /** Depth_Cue width multiplier, 1.0 nearest to 0.6 furthest. */
  wm: number;
}

const add = (p: Vec2, d: Vec2, s: number): Vec2 => ({ x: p.x + d.x * s, y: p.y + d.y * s });
const sub = (a: Vec2, b: Vec2): Vec2 => ({ x: a.x - b.x, y: a.y - b.y });
const lerp = (a: Vec2, b: Vec2, t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

function unit(v: Vec2, fallback: Vec2): { u: Vec2; length: number } {
  const length = Math.hypot(v.x, v.y);
  return length > 0.5 ? { u: { x: v.x / length, y: v.y / length }, length } : { u: fallback, length };
}

function mixHex(a: string, b: string, t: number): string {
  const ch = (h: string, o: number): number => parseInt(h.slice(1 + o, 3 + o), 16);
  const m = (o: number): string => Math.round(ch(a, o) * (1 - t) + ch(b, o) * t).toString(16).padStart(2, '0');
  return `#${m(0)}${m(2)}${m(4)}`;
}

type Builder = () => void;

/** Fills each shape with a dark outline underneath, so overlapping shapes merge into one outlined bone. */
function paintShapes(ctx: CanvasRenderingContext2D, shapes: Builder[], st: Style): void {
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.fillStyle = st.outline;
  ctx.strokeStyle = st.outline;
  ctx.lineWidth = st.ow * 2;
  for (const shape of shapes) {
    ctx.beginPath();
    shape();
    ctx.stroke();
    ctx.fill();
  }
  ctx.fillStyle = st.fill;
  for (const shape of shapes) {
    ctx.beginPath();
    shape();
    ctx.fill();
  }
}

/** Thin bones drawn as round-capped strokes: an outline stroke, then the bone stroke on top. */
function paintLines(ctx: CanvasRenderingContext2D, lines: Builder[], width: number, st: Style): void {
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  ctx.strokeStyle = st.outline;
  ctx.lineWidth = width + st.ow * 2;
  for (const line of lines) {
    ctx.beginPath();
    line();
    ctx.stroke();
  }
  ctx.strokeStyle = st.fill;
  ctx.lineWidth = width;
  for (const line of lines) {
    ctx.beginPath();
    line();
    ctx.stroke();
  }
}

function circle(ctx: CanvasRenderingContext2D, c: Vec2, r: number): void {
  ctx.moveTo(c.x + r, c.y);
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
}

/** A rounded block centred on `c`, `hw` wide on each side along `n` and `hh` on each side along `u`. */
function block(ctx: CanvasRenderingContext2D, c: Vec2, u: Vec2, n: Vec2, hw: number, hh: number): void {
  const r = Math.min(hw, hh) * 0.55;
  const pt = (a: number, b: number): Vec2 => ({ x: c.x + n.x * a + u.x * b, y: c.y + n.y * a + u.y * b });
  const corners: [number, number][] = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]];
  const start = pt(-hw + r, -hh);
  ctx.moveTo(start.x, start.y);
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % 4];
    const dx = Math.sign(bx - ax);
    const dy = Math.sign(by - ay);
    const edgeEnd = pt(bx - dx * r, by - dy * r);
    const corner = pt(bx, by);
    const next = corners[(i + 2) % 4];
    const ndx = Math.sign(next[0] - bx);
    const ndy = Math.sign(next[1] - by);
    const after = pt(bx + ndx * r, by + ndy * r);
    ctx.lineTo(edgeEnd.x, edgeEnd.y);
    ctx.quadraticCurveTo(corner.x, corner.y, after.x, after.y);
  }
  ctx.closePath();
}

/** Long-bone shaft from `a` to `b` with a waist in the middle. Skipped when the two points coincide. */
function shaft(ctx: CanvasRenderingContext2D, a: Vec2, b: Vec2, hwEnd: number, hwMid: number): void {
  const { u, length } = unit(sub(b, a), { x: 0, y: 1 });
  if (!(length > 0.5)) return;
  const n = { x: -u.y, y: u.x };
  const mid = lerp(a, b, 0.5);
  const a1 = add(a, n, hwEnd);
  const b1 = add(b, n, hwEnd);
  const b2 = add(b, n, -hwEnd);
  const a2 = add(a, n, -hwEnd);
  const c1 = add(mid, n, hwMid * 2 - hwEnd);
  const c2 = add(mid, n, -(hwMid * 2 - hwEnd));
  ctx.moveTo(a1.x, a1.y);
  ctx.quadraticCurveTo(c1.x, c1.y, b1.x, b1.y);
  ctx.lineTo(b2.x, b2.y);
  ctx.quadraticCurveTo(c2.x, c2.y, a2.x, a2.y);
  ctx.closePath();
}

/** Runs `draw` in a frame whose origin is `origin` and whose local up (negative y) points along `up`. */
function inLocalFrame(ctx: CanvasRenderingContext2D, origin: Vec2, up: Vec2, draw: () => void): void {
  ctx.save();
  ctx.translate(origin.x, origin.y);
  ctx.rotate(Math.atan2(up.x, -up.y));
  draw();
  ctx.restore();
}

type LongBone = 'upperArm' | 'forearm' | 'thigh' | 'shin';

interface EndKnob {
  /** Radius in metres. */
  r: number;
  /** Offset of each of the two condyles to either side, in metres; 0 gives a single ball. */
  spread: number;
}

interface LongBoneSpec {
  hwEnd: number;
  start: EndKnob;
  end: EndKnob;
}

const LONG_BONES: Record<LongBone, LongBoneSpec> = {
  upperArm: { hwEnd: 0.0155, start: { r: 0.03, spread: 0 }, end: { r: 0.022, spread: 0.014 } },
  forearm: { hwEnd: 0.0125, start: { r: 0.02, spread: 0.01 }, end: { r: 0.0165, spread: 0.01 } },
  thigh: { hwEnd: 0.0215, start: { r: 0.04, spread: 0 }, end: { r: 0.03, spread: 0.019 } },
  shin: { hwEnd: 0.0175, start: { r: 0.029, spread: 0.019 }, end: { r: 0.021, spread: 0.013 } },
};

function longBoneKind(bone: Bone): LongBone | null {
  const p = bone.parent.replace(/^(left|right)/, '').toLowerCase();
  const c = bone.child.replace(/^(left|right)/, '').toLowerCase();
  if (p === 'shoulder' && c === 'elbow') return 'upperArm';
  if (p === 'elbow' && c === 'wrist') return 'forearm';
  if (p === 'hip' && c === 'knee') return 'thigh';
  if (p === 'knee' && c === 'ankle') return 'shin';
  return null;
}

/**
 * Draws one skeleton in a view, clearing the canvas first. Same arguments as `drawFrankensteinFigure`:
 * `blendWeight` is passed only for the blend view inside the Transition_Window, and tints the bones
 * subtly toward blue (Clip A, weight below 0.5) or orange (Clip B). `extras.depth` gives the draw order,
 * bone widths and darkening (43.9), and `extras.hipBounce` the vertical Follow_Camera offset (43.10).
 */
export function drawSkeletonFigure(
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

  // Pad keepInside with the extents of every drawn part, so the bones and not just the joints stay inside.
  const hipSpan = Math.hypot(base.leftHip.x - base.rightHip.x, base.leftHip.y - base.rightHip.y);
  const pelvisHalf = Math.max(hipSpan / 2, PELVIS_MIN_HALF_M * scale);
  const shoulderSpan = Math.hypot(base.leftShoulder.x - base.rightShoulder.x, base.leftShoulder.y - base.rightShoulder.y);
  const ribHalfBase = ribHalfWidth(shoulderSpan, scale);
  const padded: Record<string, Vec2> = { ...base };
  const grow = (key: string, p: Vec2, r: number): void => {
    padded[`${key}:l`] = { x: p.x - r, y: p.y };
    padded[`${key}:r`] = { x: p.x + r, y: p.y };
    padded[`${key}:t`] = { x: p.x, y: p.y - r };
    padded[`${key}:b`] = { x: p.x, y: p.y + r };
  };
  const joint = (n: JointName): Vec2 => base[n];
  for (const bone of SKELETON_BONES) {
    const kind = longBoneKind(bone);
    if (!kind) continue;
    const spec = LONG_BONES[kind];
    grow(`${boneKey(bone)}:s`, joint(bone.parent), (spec.start.r + spec.start.spread) * scale + 4);
    grow(`${boneKey(bone)}:e`, joint(bone.child), (spec.end.r + spec.end.spread) * scale + 4);
  }
  for (const side of ['left', 'right'] as const) {
    grow(`${side}Hand`, joint(`${side}Wrist`), 0.13 * scale + 4);
    grow(`${side}Heel`, joint(`${side}Heel`), 0.04 * scale + 4);
    grow(`${side}Toe`, joint(`${side}Toe`), 0.07 * scale + 4);
    grow(`${side}Collar`, joint(`${side}Shoulder`), 0.035 * scale + 4);
  }
  const skullPad = SKULL_R_M * SKULL_JAW_BOTTOM * scale * 1.15 + 4;
  grow('skull', joint('head'), Math.max(skullPad, 12));
  grow('pelvis-shape', joint('pelvis'), pelvisHalf * 1.5 + 4);
  const ribPad = ribHalfBase * 1.2 + 4;
  grow('ribs-top', joint('neck'), ribPad);
  grow('ribs-mid', lerp(joint('neck'), joint('spine'), 0.5), ribPad);
  grow('ribs-low', joint('spine'), ribPad);
  const fitted = keepInside(padded, base.pelvis, area);
  const p = {} as Record<JointName, Vec2>;
  for (const name of Object.keys(base) as JointName[]) p[name] = fitted[name];
  // keepInside shrinks about the anchor when the figure is bigger than the area; sizes follow that factor.
  const shrink = (() => {
    const a = padded['skull:l'];
    const b = padded['skull:r'];
    const fa = fitted['skull:l'];
    const fb = fitted['skull:r'];
    const before = Math.hypot(a.x - b.x, a.y - b.y);
    return before > 0 ? Math.min(1, Math.hypot(fa.x - fb.x, fa.y - fb.y) / before) : 1;
  })();
  const S = scale * shrink;

  const tintColor = blendWeight === undefined ? null : blendWeight < 0.5 ? TINT_A : TINT_B;

  const depth = extras.depth;
  // Facing cue: true while the back is toward the camera. Absent means front.
  const away = extras.facing?.away ?? false;
  const styleOf = (bone: Bone): Style => {
    const wm = depth?.widthMul[boneKey(bone)] ?? 1;
    const dark = depth?.darken[boneKey(bone)] ?? 0;
    const tinted = tintColor ? mixHex(BONE_FILL, tintColor, TINT_AMOUNT) : BONE_FILL;
    return {
      fill: darkenColor(tinted, dark),
      tooth: darkenColor(TOOTH_FILL, dark),
      outline: unfilled ? UNFILLED_COLOR : BONE_OUTLINE,
      ow: Math.max(1.5 * wm, 0.9),
      wm,
    };
  };
  const px = (metres: number, minPx: number, st: Style): number => Math.max(metres * S, minPx) * st.wm;

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, area.widthPx, area.heightPx);
  ctx.clip();
  if (unfilled) ctx.globalAlpha = 0.55;

  // ----- Parts -----

  const drawLongBone = (bone: Bone, kind: LongBone, st: Style): void => {
    const spec = LONG_BONES[kind];
    const a = p[bone.parent];
    const b = p[bone.child];
    const { u, length } = unit(sub(b, a), { x: 0, y: 1 });
    if (!(length > 0.5)) return;
    const n = { x: -u.y, y: u.x };
    const knob = (at: Vec2, k: EndKnob, out: Builder[]): void => {
      const r = px(k.r, 2.6, st);
      if (k.spread === 0) {
        out.push(() => circle(ctx, at, r));
      } else {
        const d = px(k.spread, 1.6, st);
        out.push(() => circle(ctx, add(at, n, d), r));
        out.push(() => circle(ctx, add(at, n, -d), r));
      }
    };
    const shapes: Builder[] = [() => shaft(ctx, a, b, px(spec.hwEnd, 2, st), px(spec.hwEnd * 0.62, 1.4, st))];
    knob(a, spec.start, shapes);
    knob(b, spec.end, shapes);
    paintShapes(ctx, shapes, st);
  };

  const drawHand = (bone: Bone, st: Style): void => {
    const wrist = p[bone.child];
    const { u, length } = unit(sub(wrist, p[bone.parent]), { x: 0, y: 1 });
    if (!(length > 0.5)) return;
    const n = { x: -u.y, y: u.x };
    // Hand_Figure (50.1): a carpal block, five metacarpals and the finger bones, each a shaft with a knuckle knob
    // at every joint, in a fixed relaxed curl. All lengths are fixed fractions of the scale, so the output is
    // deterministic, and every part stays within 0.125 * scale of the wrist.
    const side = (bone.child.startsWith('left') ? 1 : -1) * (away ? -1 : 1);
    const hst: Style = { ...st, ow: Math.max(st.ow * 0.55, 0.7) };
    const len = (m: number): number => m * S * st.wm;
    const dirAt = (a: number): Vec2 => ({ x: u.x * Math.cos(a) - u.y * Math.sin(a), y: u.x * Math.sin(a) + u.y * Math.cos(a) });
    const CURL = 0.1;
    // [fan angle, offset across the palm base (m), start along the palm (m), metacarpal (m), phalanges (m), half-width (m)]
    const digits: [number, number, number, number, number[], number][] = [
      [-0.95, -0.017, 0.006, 0.03, [0.024, 0.018], 0.0072],
      [-0.42, -0.0125, 0.014, 0.046, [0.02, 0.013, 0.011], 0.0062],
      [-0.14, -0.0042, 0.013, 0.05, [0.023, 0.015, 0.012], 0.0066],
      [0.14, 0.0045, 0.013, 0.046, [0.021, 0.014, 0.011], 0.006],
      [0.42, 0.012, 0.014, 0.04, [0.016, 0.011, 0.01], 0.0052],
    ];
    // One path for all the bones: the shafts and the counter-clockwise knobs wind the same way, so overlaps merge.
    const knob = (c: Vec2, r: number): void => {
      ctx.moveTo(c.x + r, c.y);
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2, true);
    };
    const shapes: Builder[] = [];
    for (const [angle, across, along, meta, phalanges, hw] of digits) {
      const a = angle * 1.35 * side;
      const w = px(hw, 0.9, st);
      const bone2 = (from: Vec2, to: Vec2): void => {
        shapes.push(() => shaft(ctx, from, to, w, w * 0.78));
        shapes.push(() => knob(to, w * 1.3));
      };
      let at = add(add(wrist, u, len(along)), n, len(across) * side);
      const base = at;
      shapes.push(() => knob(base, w * 1.3));
      let next = add(at, dirAt(a * 0.45), len(meta));
      bone2(at, next);
      at = next;
      phalanges.forEach((l, j) => {
        next = add(at, dirAt(a - side * CURL * (j + 1)), len(l));
        bone2(at, next);
        at = next;
      });
    }
    paintShapes(ctx, [() => block(ctx, add(wrist, u, len(0.012)), u, n, px(0.019, 2.2, st), len(0.011)), () => { for (const s of shapes) s(); }], hst);
  };

  const drawFoot = (bone: Bone, st: Style): void => {
    const ankle = p[bone.parent];
    const end = p[bone.child];
    const isToe = bone.child.endsWith('Toe');
    // Depth_Cue (50.6): the foot takes the style of the shin Bone, the Bone that ends at the ankle.
    const shin = SKELETON_BONES.find((b) => b.child === bone.parent);
    const fst = shin ? styleOf(shin) : st;
    const { u, length } = unit(sub(end, ankle), { x: 0, y: 1 });
    if (!(length > 0.5)) return;
    const shapes: Builder[] = [() => shaft(ctx, ankle, end, px(isToe ? 0.015 : 0.016, 1.8, fst), px(isToe ? 0.0095 : 0.011, 1.2, fst))];
    shapes.push(() => circle(ctx, end, px(isToe ? 0.0165 : 0.022, 2.2, fst)));
    if (!isToe) shapes.push(() => circle(ctx, ankle, px(0.021, 2.4, fst)));
    paintShapes(ctx, shapes, fst);
    if (!isToe) return;
    // Foot_Figure (50.2): three arch bones (metatarsals) from the heel toward the toe point and five two-bone toes
    // fanned from the toe point, from the heel-to-toe direction. Fixed lengths, so the output is deterministic,
    // and every part stays within 0.065 * scale of the toe point.
    const heel = p[bone.child.replace('Toe', 'Heel') as JointName];
    const { u: hu } = unit(sub(end, heel), u);
    const hn = { x: -hu.y, y: hu.x };
    const side = (bone.child.startsWith('left') ? 1 : -1) * (away ? -1 : 1);
    const fine: Style = { ...fst, ow: Math.max(fst.ow * 0.55, 0.7) };
    const len = (m: number): number => m * S * fst.wm;
    const dirAt = (a: number): Vec2 => ({ x: hu.x * Math.cos(a) - hu.y * Math.sin(a), y: hu.x * Math.sin(a) + hu.y * Math.cos(a) });
    const knob = (c: Vec2, r: number): void => {
      ctx.moveTo(c.x + r, c.y);
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2, true);
    };
    const parts: Builder[] = [];
    const tarsus = lerp(heel, end, 0.34);
    for (const k of [-1, 0, 1]) {
      const w = px(0.0058, 0.9, fst);
      const from = add(tarsus, hn, k * len(0.005));
      const to = add(add(end, hn, k * len(0.011)), hu, -len(0.006));
      parts.push(() => shaft(ctx, from, to, w, w * 0.75));
      parts.push(() => knob(from, w * 1.3));
      parts.push(() => knob(to, w * 1.35));
    }
    // [offset across the ball (m), fan angle, phalanges (m), half-width (m)], the big toe first and thickest.
    const toes: [number, number, number[], number][] = [
      [-0.019, -0.2, [0.026, 0.018], 0.0072],
      [-0.0085, -0.07, [0.02, 0.014], 0.005],
      [0.0018, 0.11, [0.019, 0.013], 0.0046],
      [0.0108, 0.3, [0.017, 0.012], 0.0043],
      [0.0188, 0.5, [0.014, 0.01], 0.004],
    ];
    for (const [across, angle, phalanges, hw] of toes) {
      const w = px(hw, 0.9, fst);
      let at = add(end, hn, len(across) * side);
      const base = at;
      parts.push(() => knob(base, w * 1.3));
      phalanges.forEach((l, j) => {
        const next = add(at, dirAt(angle * side * (1 + 0.25 * j)), len(l));
        const a0 = at;
        parts.push(() => shaft(ctx, a0, next, w, w * 0.78));
        parts.push(() => knob(next, w * 1.3));
        at = next;
      });
    }
    paintShapes(ctx, [() => { for (const s of parts) s(); }], fine);
  };

  const drawClavicle = (bone: Bone, st: Style): void => {
    const a = p[bone.parent];
    const b = p[bone.child];
    const { u, length } = unit(sub(b, a), { x: 1, y: 0 });
    if (!(length > 0.5)) return;
    const n = { x: -u.y, y: u.x };
    const bow = px(0.014, 1.5, st) * (bone.child.startsWith('left') ? 1 : -1);
    const ctl = add(lerp(a, b, 0.5), n, bow);
    paintLines(
      ctx,
      [
        () => {
          ctx.moveTo(a.x, a.y);
          ctx.quadraticCurveTo(ctl.x, ctl.y, b.x, b.y);
        },
      ],
      px(0.0155, 2.2, st),
      st,
    );
    paintShapes(ctx, [() => circle(ctx, b, px(0.02, 2.6, st))], st);
  };

  const drawVertebrae = (indices: number[], st: Style): void => {
    const lower = unit(sub(p.spine, p.pelvis), { x: 0, y: -1 });
    const upper = unit(sub(p.neck, p.spine), { x: 0, y: -1 });
    const total = lower.length + upper.length;
    if (!(total > 1)) return;
    const along = (t: number): { at: Vec2; u: Vec2 } => {
      const d = t * total;
      return d <= lower.length
        ? { at: add(p.pelvis, lower.u, d), u: lower.u }
        : { at: add(p.spine, upper.u, d - lower.length), u: upper.u };
    };
    for (const i of indices) {
      const t = 0.045 + (0.955 * (i + 0.5)) / VERTEBRA_COUNT;
      const { at, u } = along(Math.min(t, 1));
      const n = { x: -u.y, y: u.x };
      const taper = 1 - 0.38 * (i / (VERTEBRA_COUNT - 1));
      const hh = (total / VERTEBRA_COUNT) * 0.36;
      const hw = px(0.026 * taper, 2.2, st);
      const nub = px(0.043 * taper, 3.4, st);
      paintShapes(
        ctx,
        [
          () => block(ctx, at, u, n, nub, Math.max(hh * 0.4, 0.8)),
          () => block(ctx, at, u, n, hw, Math.max(hh, 1.2)),
        ],
        st,
      );
    }
  };

  const drawRibcage = (st: Style): void => {
    const top = p.neck;
    const axis = unit(sub(p.spine, p.neck), { x: 0, y: 1 });
    if (!(axis.length > 0.5)) return;
    const a = axis.u;
    const lateral = { x: -a.y, y: a.x };
    const shoulderSpan = Math.hypot(p.leftShoulder.x - p.rightShoulder.x, p.leftShoulder.y - p.rightShoulder.y);
    const wMax = ribHalfWidth(shoulderSpan, S);
    const ribLength = axis.length * 1.12;
    const ribW = px(0.0125, 2, st);
    const ribs: Builder[] = [];
    for (let i = 0; i < RIB_PAIRS; i++) {
      const t = i / (RIB_PAIRS - 1);
      const c = add(top, a, (0.1 + 0.9 * t) * ribLength);
      const width = wMax * (0.55 + 0.45 * Math.sin(Math.PI * (0.9 * t + 0.1))) * st.wm ** 0.3;
      const drop = S * (0.05 + 0.025 * t) * (1 - 0.35 * t);
      const lift = S * 0.012;
      for (const side of [-1, 1]) {
        ribs.push(() => {
          const start = add(c, lateral, side * S * 0.014);
          const c1 = add(add(c, lateral, side * width * 1.02), a, -lift);
          const c2 = add(add(c, lateral, side * width * 1.08), a, drop * 0.55);
          const end = add(add(c, lateral, side * S * 0.026), a, drop);
          ctx.moveTo(start.x, start.y);
          ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
        });
      }
    }
    paintLines(ctx, ribs, ribW, st);
    if (away) return; // no sternum on the back
    const sternumTop = add(top, a, 0.07 * ribLength);
    const sternumBottom = add(top, a, 0.66 * ribLength);
    const xiphoid = add(sternumBottom, a, S * 0.03);
    paintLines(
      ctx,
      [
        () => {
          ctx.moveTo(sternumTop.x, sternumTop.y);
          ctx.lineTo(sternumBottom.x, sternumBottom.y);
        },
      ],
      px(0.02, 2.8, st),
      st,
    );
    paintLines(
      ctx,
      [
        () => {
          ctx.moveTo(sternumBottom.x, sternumBottom.y);
          ctx.lineTo(xiphoid.x, xiphoid.y);
        },
      ],
      px(0.009, 1.5, st),
      st,
    );
  };

  const drawPelvis = (st: Style): void => {
    const up = unit(sub(p.spine, p.pelvis), { x: 0, y: -1 }).u;
    const hv = sub(p.rightHip, p.leftHip);
    const h = Math.max(Math.hypot(hv.x, hv.y) / 2, PELVIS_MIN_HALF_M * S);
    inLocalFrame(ctx, p.pelvis, up, () => {
      // Local frame: x across the hips, negative y toward the spine.
      const wing: Builder = () => {
        ctx.moveTo(0, -0.3 * h);
        ctx.bezierCurveTo(0.35 * h, -0.95 * h, 1.0 * h, -1.05 * h, 1.28 * h, -0.72 * h);
        ctx.bezierCurveTo(1.45 * h, -0.5 * h, 1.32 * h, -0.1 * h, 1.08 * h, 0.08 * h);
        ctx.bezierCurveTo(1.04 * h, 0.4 * h, 0.78 * h, 0.78 * h, 0.46 * h, 1.0 * h);
        ctx.lineTo(0.14 * h, 0.84 * h);
        ctx.quadraticCurveTo(0, 0.68 * h, -0.14 * h, 0.84 * h);
        ctx.lineTo(-0.46 * h, 1.0 * h);
        ctx.bezierCurveTo(-0.78 * h, 0.78 * h, -1.04 * h, 0.4 * h, -1.08 * h, 0.08 * h);
        ctx.bezierCurveTo(-1.32 * h, -0.1 * h, -1.45 * h, -0.5 * h, -1.28 * h, -0.72 * h);
        ctx.bezierCurveTo(-1.0 * h, -1.05 * h, -0.35 * h, -0.95 * h, 0, -0.3 * h);
        ctx.closePath();
      };
      paintShapes(ctx, [wing], st);
      // Sacrum between the wings.
      paintShapes(
        ctx,
        [
          () => {
            ctx.moveTo(-0.3 * h, -0.62 * h);
            ctx.lineTo(0.3 * h, -0.62 * h);
            ctx.quadraticCurveTo(0.26 * h, 0.1 * h, 0, 0.5 * h);
            ctx.quadraticCurveTo(-0.26 * h, 0.1 * h, -0.3 * h, -0.62 * h);
            ctx.closePath();
          },
        ],
        st,
      );
      // Openings: the two obturator holes and the two hip sockets.
      ctx.fillStyle = SOCKET_FILL;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * 0.62 * h, 0.52 * h, 0.17 * h, 0.27 * h, side * 0.35, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(side * 1.0 * h, 0.02 * h, Math.max(0.17 * h, 1.4), 0, Math.PI * 2);
        ctx.fill();
      }
    });
  };

  const drawSkull = (st: Style): void => {
    const neckToHead = unit(sub(p.head, p.neck), { x: 0, y: -1 });
    const up = neckToHead.u;
    const r = Math.max(SKULL_R_M * S, 7) * (0.94 + 0.06 * st.wm);
    // Cervical vertebrae between the neck joint and the underside of the jaw.
    const jawBottom = add(p.head, up, -SKULL_JAW_BOTTOM * r);
    const cervical = unit(sub(jawBottom, p.neck), up);
    if (cervical.length > 0.02 * S && sub(jawBottom, p.neck).x * up.x + sub(jawBottom, p.neck).y * up.y > 0) {
      const n = { x: -up.y, y: up.x };
      for (let i = 0; i < CERVICAL_COUNT; i++) {
        const c = lerp(p.neck, jawBottom, (i + 0.5) / CERVICAL_COUNT);
        const hh = Math.min((cervical.length / CERVICAL_COUNT) * 0.36, 0.011 * S);
        paintShapes(ctx, [() => block(ctx, c, up, n, px(0.02, 2, st), Math.max(hh, 1))], st);
      }
    }
    inLocalFrame(ctx, p.head, up, () => {
      // Local frame: negative y toward the top of the head, x across.
      if (away) {
        // Back of the skull: cranium and a closed occiput, with no sockets, nose, teeth or jaw.
        paintShapes(
          ctx,
          [
            () => {
              ctx.ellipse(0, -0.28 * r, 1.02 * r, 1.1 * r, 0, 0, Math.PI * 2);
            },
            () => {
              ctx.moveTo(-0.86 * r, 0.1 * r);
              ctx.bezierCurveTo(-0.9 * r, 0.7 * r, -0.62 * r, 1.0 * r, -0.4 * r, 1.3 * r);
              ctx.lineTo(0.4 * r, 1.3 * r);
              ctx.bezierCurveTo(0.62 * r, 1.0 * r, 0.9 * r, 0.7 * r, 0.86 * r, 0.1 * r);
              ctx.closePath();
            },
          ],
          st,
        );
        // Occipital shading, then the sagittal seam down the middle and the lambdoid seam in an inverted V.
        ctx.fillStyle = 'rgba(43, 38, 32, 0.16)';
        ctx.beginPath();
        ctx.ellipse(0, 0.5 * r, 0.62 * r, 0.5 * r, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = st.outline;
        ctx.lineWidth = Math.max(st.ow * 0.7, 0.8);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(0, -1.36 * r);
        ctx.quadraticCurveTo(0.06 * r, -0.7 * r, 0, -0.1 * r);
        ctx.moveTo(0, -0.1 * r);
        ctx.quadraticCurveTo(-0.3 * r, -0.2 * r, -0.72 * r, -0.02 * r);
        ctx.moveTo(0, -0.1 * r);
        ctx.quadraticCurveTo(0.3 * r, -0.2 * r, 0.72 * r, -0.02 * r);
        ctx.stroke();
        return;
      }
      // Lower jaw, with an arm up each side to the skull.
      paintLines(
        ctx,
        [-1, 1].map((side) => () => {
          ctx.moveTo(side * 0.76 * r, 0.3 * r);
          ctx.lineTo(side * 0.68 * r, 1.36 * r);
        }),
        0.2 * r,
        st,
      );
      paintShapes(
        ctx,
        [
          () => {
            ctx.moveTo(-0.7 * r, 1.3 * r);
            ctx.lineTo(0.7 * r, 1.3 * r);
            ctx.quadraticCurveTo(0.66 * r, 1.84 * r, 0, 1.9 * r);
            ctx.quadraticCurveTo(-0.66 * r, 1.84 * r, -0.7 * r, 1.3 * r);
            ctx.closePath();
          },
        ],
        st,
      );
      // Cranium and face.
      paintShapes(
        ctx,
        [
          () => {
            ctx.ellipse(0, -0.28 * r, 1.02 * r, 1.1 * r, 0, 0, Math.PI * 2);
          },
          () => {
            ctx.moveTo(-0.8 * r, 0.05 * r);
            ctx.bezierCurveTo(-0.9 * r, 0.5 * r, -0.62 * r, 0.75 * r, -0.5 * r, 1.04 * r);
            ctx.lineTo(0.5 * r, 1.04 * r);
            ctx.bezierCurveTo(0.62 * r, 0.75 * r, 0.9 * r, 0.5 * r, 0.8 * r, 0.05 * r);
            ctx.closePath();
          },
        ],
        st,
      );
      // Eye sockets and nasal opening.
      ctx.fillStyle = SOCKET_FILL;
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * 0.42 * r, 0.1 * r, 0.3 * r, 0.34 * r, side * 0.18, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(0, 0.4 * r);
      ctx.lineTo(-0.15 * r, 0.82 * r);
      ctx.quadraticCurveTo(0, 0.7 * r, 0.15 * r, 0.82 * r);
      ctx.closePath();
      ctx.fill();
      // Teeth: an upper row under the face and a lower row on the jaw.
      const teeth = 4;
      const tw = (0.88 * r) / teeth;
      ctx.fillStyle = st.tooth;
      ctx.strokeStyle = st.outline;
      ctx.lineWidth = Math.max(st.ow * 0.45, 0.6);
      ctx.lineJoin = 'round';
      for (let i = 0; i < teeth; i++) {
        const x = -0.44 * r + i * tw;
        ctx.beginPath();
        ctx.rect(x, 0.9 * r, tw * 0.9, 0.22 * r);
        ctx.fill();
        ctx.stroke();
        ctx.beginPath();
        ctx.rect(x, 1.2 * r, tw * 0.9, 0.22 * r);
        ctx.fill();
        ctx.stroke();
      }
    });
  };

  // ----- Drawing order and the parts of each Bone -----

  let pelvisDrawn = false;
  const ensurePelvis = (st: Style): void => {
    if (pelvisDrawn) return;
    pelvisDrawn = true;
    drawPelvis(st);
  };
  const lowerIdx = [...Array(VERTEBRA_COUNT).keys()].filter((i) => i < VERTEBRA_COUNT / 2);
  const upperIdx = [...Array(VERTEBRA_COUNT).keys()].filter((i) => i >= VERTEBRA_COUNT / 2);

  const drawBone = (bone: Bone): void => {
    const st = styleOf(bone);
    const key = boneKey(bone);
    const kind = longBoneKind(bone);
    if (kind) {
      drawLongBone(bone, kind, st);
      if (kind === 'forearm') drawHand(bone, st);
      return;
    }
    if (key === 'pelvis>spine') {
      ensurePelvis(st);
      drawVertebrae(lowerIdx, st);
    } else if (key === 'spine>neck') {
      // Seen from behind the spine lies on top of the ribs; seen from the front the ribs and sternum lie on it.
      if (away) {
        drawRibcage(st);
        drawVertebrae(upperIdx, st);
      } else {
        drawVertebrae(upperIdx, st);
        drawRibcage(st);
      }
    } else if (key === 'neck>head') {
      drawSkull(st);
    } else if (bone.parent === 'neck') {
      drawClavicle(bone, st);
    } else if (bone.parent === 'pelvis') {
      ensurePelvis(st);
    } else if (bone.child.endsWith('Heel') || bone.child.endsWith('Toe')) {
      drawFoot(bone, st);
    }
  };

  for (const bone of depth ? depth.order : SKELETON_BONES) drawBone(bone);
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

/** Half-width of the ribcage in px from the shoulder span: about 0.8 of the half span, within sane limits. */
function ribHalfWidth(shoulderSpanPx: number, scale: number): number {
  return Math.min(Math.max(shoulderSpanPx * 0.4, 0.075 * scale), 0.15 * scale);
}
