// Example tests for the Frankenstein figure renderer (mashup-video task 3.3; Requirements 24.1, 24.2, 24.3, 24.6, 25.2, 25.3).
// A recording fake CanvasRenderingContext2D stands in for the canvas; the repository has no jsdom.
import { describe, expect, it, vi } from 'vitest';
import { SKELETON_BONES } from '../src/blend/skeleton';
import type { Bone } from '../src/blend/skeleton';
import type { Clip } from '../src/blend/types';
import { parseSampleClip } from '../src/extract/sampleClip';
import { viewScale } from '../src/ui/canvasView';
import { drawFrankensteinFigure, limbSideOf, patchStyleFor } from '../src/ui/frankensteinFigure';
import type { LimbSide } from '../src/ui/frankensteinFigure';
import { medianBoneLengths } from '../src/ui/projection';
import type { DrawingArea } from '../src/ui/projection';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const rendererSource = import.meta.glob('../src/ui/frankensteinFigure.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

interface Pt {
  x: number;
  y: number;
  clips: number;
}
interface Call {
  op: string;
  args: unknown[];
  style: { fillStyle: unknown; strokeStyle: unknown; lineWidth: number; globalAlpha: number };
  clips: number;
}

/** Recording context: logs every call and the geometry points drawn, and tracks the clip depth per save level. */
class RecordingContext {
  canvas: { width: number; height: number };
  fillStyle: unknown = '#000';
  strokeStyle: unknown = '#000';
  lineWidth = 1;
  globalAlpha = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  font = '';
  textBaseline = '';
  calls: Call[] = [];
  points: Pt[] = [];
  private stack: number[] = [0];
  private saved: { fillStyle: unknown; strokeStyle: unknown; lineWidth: number; globalAlpha: number }[] = [];

  constructor(width: number, height: number) {
    this.canvas = { width, height };
  }
  private get clips(): number {
    return this.stack[this.stack.length - 1];
  }
  private log(op: string, args: unknown[]): void {
    this.calls.push({
      op,
      args,
      clips: this.clips,
      style: { fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, globalAlpha: this.globalAlpha },
    });
  }
  private point(x: number, y: number): void {
    this.points.push({ x, y, clips: this.clips });
  }
  save(): void {
    this.stack.push(this.clips);
    this.saved.push({ fillStyle: this.fillStyle, strokeStyle: this.strokeStyle, lineWidth: this.lineWidth, globalAlpha: this.globalAlpha });
    this.log('save', []);
  }
  restore(): void {
    this.stack.pop();
    const s = this.saved.pop();
    if (s) Object.assign(this, s);
    this.log('restore', []);
  }
  clip(): void {
    this.stack[this.stack.length - 1] += 1;
    this.log('clip', []);
  }
  beginPath(): void { this.log('beginPath', []); }
  closePath(): void { this.log('closePath', []); }
  moveTo(x: number, y: number): void { this.log('moveTo', [x, y]); this.point(x, y); }
  lineTo(x: number, y: number): void { this.log('lineTo', [x, y]); this.point(x, y); }
  arc(x: number, y: number, r: number): void {
    this.log('arc', [x, y, r]);
    for (const [dx, dy] of [[-r, 0], [r, 0], [0, -r], [0, r]]) this.point(x + dx, y + dy);
  }
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number): void {
    this.log('ellipse', [x, y, rx, ry, rotation]);
    const r = Math.max(rx, ry); // conservative bounding circle
    for (const [dx, dy] of [[-r, 0], [r, 0], [0, -r], [0, r]]) this.point(x + dx, y + dy);
  }
  rect(x: number, y: number, w: number, h: number): void { this.log('rect', [x, y, w, h]); }
  fill(): void { this.log('fill', []); }
  stroke(): void { this.log('stroke', []); }
  clearRect(x: number, y: number, w: number, h: number): void { this.log('clearRect', [x, y, w, h]); }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.log('fillRect', [x, y, w, h]);
    if (this.clips === 0) { this.point(x, y); this.point(x + w, y + h); }
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.log('strokeRect', [x, y, w, h]);
    this.point(x, y);
    this.point(x + w, y + h);
  }
  fillText(text: string): void { this.log('fillText', [text]); }
  setLineDash(d: number[]): void { this.log('setLineDash', [d]); }
  // Image-related methods: any use is a test failure (no image loading).
  drawImage(): void { throw new Error('drawImage is not allowed'); }
  createPattern(): void { throw new Error('createPattern is not allowed'); }
  putImageData(): void { throw new Error('putImageData is not allowed'); }

  asCtx(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D;
  }
  of(op: string): Call[] {
    return this.calls.filter((c) => c.op === op);
  }
}

function loadClip(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const frames = raw.frames.map((f) => {
    if (f === null) throw new Error(`${name} has an undetected frame`);
    return f;
  });
  return { frames, sources: frames.map(() => 'detected' as const) };
}

const clips: [string, Clip][] = [
  ['A', loadClip(sampleA, 'a.json')],
  ['B', loadClip(sampleB, 'b.json')],
];
const AREAS: DrawingArea[] = [
  { widthPx: 640, heightPx: 360 },
  { widthPx: 360, heightPx: 640 },
];
const SEAM_COLOR = 'rgba(43, 34, 48, 0.75)';

function sampleFrames(clip: Clip): number[] {
  const n = clip.frames.length;
  const idx: number[] = [];
  for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 12))) idx.push(i);
  idx.push(n - 1);
  return idx;
}

function draw(clip: Clip, i: number, area: DrawingArea, follow: boolean, unfilled = false, weight?: number, label?: string) {
  const scale = viewScale(medianBoneLengths(clip), area);
  const ctx = new RecordingContext(area.widthPx, area.heightPx);
  drawFrankensteinFigure(ctx.asCtx(), clip.frames[i], area, scale, unfilled, follow, weight, label);
  return ctx;
}

const mirror = (name: string): string =>
  name.startsWith('left') ? 'right' + name.slice(4) : name.startsWith('right') ? 'left' + name.slice(5) : name;

describe('patchStyleFor and limbSideOf', () => {
  it('returns the same style for the same Bone and side on every call', () => {
    for (const bone of SKELETON_BONES) {
      const side = limbSideOf(bone);
      expect(patchStyleFor(bone, side)).toEqual(patchStyleFor(bone, side));
      expect(patchStyleFor({ ...bone }, side)).toEqual(patchStyleFor(bone, side));
    }
  });

  it('assigns a side to every Bone, with left, right and centre all present', () => {
    const sides = new Set(SKELETON_BONES.map(limbSideOf));
    expect(sides).toEqual(new Set<LimbSide>(['left', 'right', 'center']));
    expect(limbSideOf({ parent: 'pelvis', child: 'spine' })).toBe('center');
    expect(limbSideOf({ parent: 'leftHip', child: 'leftKnee' })).toBe('left');
    expect(limbSideOf({ parent: 'rightHip', child: 'rightKnee' })).toBe('right');
  });

  it('gives mirrored left and right Bones different fills and patterns', () => {
    const leftBones = SKELETON_BONES.filter((b) => limbSideOf(b) === 'left');
    expect(leftBones.length).toBeGreaterThan(0);
    for (const l of leftBones) {
      const r = SKELETON_BONES.find((b) => b.parent === mirror(l.parent) && b.child === mirror(l.child)) as Bone;
      expect(r).toBeDefined();
      expect(limbSideOf(r)).toBe('right');
      const sl = patchStyleFor(l, 'left');
      const sr = patchStyleFor(r, 'right');
      expect(sl.fill).not.toBe(sr.fill);
      expect(sl.pattern).not.toBe(sr.pattern);
    }
  });

  it('uses both left and right fills when a frame is drawn', () => {
    const ctx = draw(clips[0][1], 10, AREAS[0], false);
    const fills = new Set(ctx.of('fillRect').map((c) => c.style.fillStyle));
    const left = SKELETON_BONES.filter((b) => limbSideOf(b) === 'left').map((b) => patchStyleFor(b, 'left').fill);
    const right = SKELETON_BONES.filter((b) => limbSideOf(b) === 'right').map((b) => patchStyleFor(b, 'right').fill);
    expect(left.some((f) => fills.has(f))).toBe(true);
    expect(right.some((f) => fills.has(f))).toBe(true);
  });
});

describe('drawFrankensteinFigure geometry', () => {
  for (const [name, clip] of clips) {
    for (const follow of [false, true]) {
      it(`keeps every drawn point inside the drawing area (Clip ${name}, Follow_Camera ${follow})`, () => {
        for (const area of AREAS) {
          for (const i of sampleFrames(clip)) {
            const ctx = draw(clip, i, area, follow);
            // Points drawn under a panel or head clip (patterns, half planes) are cut by that clip and are not checked.
            const checked = ctx.points.filter((p) => p.clips <= 1);
            expect(checked.length).toBeGreaterThan(50);
            // One assertion per frame on the extremes: the same condition as one check per point, without
            // tens of thousands of expect() calls (which made this test take about 1.5 s alone).
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const p of checked) {
              minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
              minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
            }
            expect(Number.isFinite(minX + maxX + minY + maxY)).toBe(true);
            expect(minX).toBeGreaterThanOrEqual(-1e-6);
            expect(minY).toBeGreaterThanOrEqual(-1e-6);
            expect(maxX).toBeLessThanOrEqual(area.widthPx + 1e-6);
            expect(maxY).toBeLessThanOrEqual(area.heightPx + 1e-6);
          }
        }
      }, 20000);
    }
  }

  it('draws a seam line and a row of stitches at both ends of every Bone, plus the head seam', () => {
    for (const [, clip] of clips) {
      for (const i of sampleFrames(clip)) {
        const ctx = draw(clip, i, AREAS[0], false);
        const strokes = ctx.of('stroke');
        const seams = strokes.filter((c) => c.style.strokeStyle === SEAM_COLOR && c.style.lineWidth === 1.4);
        const stitches = strokes.filter((c) => c.style.lineWidth === 1.7);
        const expected = SKELETON_BONES.length * 2 + 1;
        expect(seams).toHaveLength(expected);
        expect(stitches).toHaveLength(expected);
      }
    }
  });

  it('draws every stitch row with 5 stitches per joint seam and 6 on the head seam', () => {
    const ctx = draw(clips[0][1], 20, AREAS[0], false);
    // Count lineTo calls between each stitch-width stroke and the beginPath before it.
    const counts: number[] = [];
    let moves = 0;
    for (const c of ctx.calls) {
      if (c.op === 'beginPath') moves = 0;
      else if (c.op === 'moveTo') moves++;
      else if (c.op === 'stroke' && c.style.lineWidth === 1.7) counts.push(moves);
    }
    expect(counts.filter((n) => n === 5)).toHaveLength(SKELETON_BONES.length * 2);
    expect(counts.filter((n) => n === 6)).toHaveLength(1);
  });

  it('draws one outline panel per Bone', () => {
    const ctx = draw(clips[1][1], 5, AREAS[0], false);
    const outlines = ctx.of('stroke').filter((c) => c.style.lineWidth === 2 && c.style.strokeStyle === '#2b2230');
    // One per panel plus the head outline.
    expect(outlines).toHaveLength(SKELETON_BONES.length + 1);
  });

  it('draws the head as a rounded ellipse and draws no neck bolts', () => {
    for (const [, clip] of clips) {
      const ctx = draw(clip, 10, AREAS[0], false);
      const ellipses = ctx.of('ellipse');
      // Two half-head clips and the outline, all the same ellipse.
      expect(ellipses).toHaveLength(3);
      for (const e of ellipses) expect(e.args).toEqual(ellipses[0].args);
      const [hx, hy, rx, ry] = ellipses[0].args as number[];
      expect(rx).toBeGreaterThan(0);
      expect(ry / rx).toBeGreaterThan(0.8);
      expect(ry / rx).toBeLessThan(1.8);

      // Arcs are only pattern dots (radius 1.4) and the two button eyes, and the eyes sit inside the head.
      const arcs = ctx.of('arc');
      const eyes = arcs.filter((a) => (a.args[2] as number) !== 1.4);
      expect(eyes).toHaveLength(2);
      for (const eye of eyes) {
        const [ex, ey] = eye.args as number[];
        expect(Math.hypot(ex - hx, ey - hy)).toBeLessThan(Math.max(rx, ry));
      }
      // Rectangles are only the background, panel and head fabric fills and tints, never small bolt-sized shapes.
      for (const r of ctx.of('fillRect')) {
        const [, , w, h] = r.args as number[];
        expect(Math.min(w, h)).toBeGreaterThan(20);
      }
    }
  });

  it('draws no arc or ellipse near either side of the neck other than the head itself', () => {
    const ctx = draw(clips[0][1], 10, AREAS[0], false);
    const [hx, hy, rx, ry] = ctx.of('ellipse')[0].args as number[];
    const headR = Math.max(rx, ry);
    const shapes = [...ctx.of('arc'), ...ctx.of('ellipse')].filter((c) => (c.args[2] as number) !== 1.4);
    for (const s of shapes) {
      const [x, y] = s.args as number[];
      expect(Math.hypot(x - hx, y - hy)).toBeLessThan(headR);
    }
  });

  it('does not change the pose data', () => {
    for (const [, clip] of clips) {
      const before = JSON.stringify(clip.frames[10]);
      draw(clip, 10, AREAS[0], true);
      draw(clip, 10, AREAS[0], false, true, 0.7);
      expect(JSON.stringify(clip.frames[10])).toBe(before);
    }
  });

  it('is deterministic: the same input records the same calls', () => {
    const a = draw(clips[0][1], 12, AREAS[0], true);
    const b = draw(clips[0][1], 12, AREAS[0], true);
    expect(a.calls).toEqual(b.calls);
  });

  it('tints the Bones as Clip A below 0.5 and as Clip B from 0.5, and not at all without a weight', () => {
    const tints = (w?: number): unknown[] =>
      draw(clips[0][1], 10, AREAS[0], false, false, w)
        .of('fillRect')
        .map((c) => c.style.fillStyle)
        .filter((s) => typeof s === 'string' && s.startsWith('rgba('));
    expect(tints()).toHaveLength(0);
    const a = tints(0.49);
    const b = tints(0.5);
    expect(a.length).toBeGreaterThan(0);
    expect(new Set(a).size).toBe(1);
    expect(new Set(b).size).toBe(1);
    expect(a[0]).not.toBe(b[0]);
  });
});

describe('unfilled frames', () => {
  it('marks an unfilled frame with text, a border and a faded dashed outline', () => {
    const ctx = draw(clips[0][1], 10, AREAS[0], false, true);
    expect(ctx.of('fillText').some((c) => c.args[0] === 'UNFILLED FRAME')).toBe(true);
    const border = ctx.of('strokeRect');
    expect(border).toHaveLength(1);
    expect(border[0].style.strokeStyle).toBe('#d98200');
    expect(ctx.calls.some((c) => c.op === 'setLineDash' && (c.args[0] as number[]).length > 0)).toBe(true);
    expect(ctx.of('fillRect').some((c) => c.style.globalAlpha < 1)).toBe(true);
  });

  it('draws no marker on a filled frame, and places the marker below a label when one is given', () => {
    const filled = draw(clips[0][1], 10, AREAS[0], false, false);
    expect(filled.of('fillText')).toHaveLength(0);
    expect(filled.of('strokeRect')).toHaveLength(0);
    const labelled = draw(clips[0][1], 10, AREAS[0], false, true, undefined, 'Clip A');
    expect(labelled.of('fillText').map((c) => c.args[0])).toEqual(['Clip A', 'UNFILLED FRAME']);
  });

  it('keeps unfilled frames inside the drawing area too', () => {
    const area = AREAS[0];
    const ctx = draw(clips[1][1], 30, area, true, true);
    for (const p of ctx.points.filter((q) => q.clips <= 1)) {
      expect(p.x).toBeGreaterThanOrEqual(-1e-6);
      expect(p.x).toBeLessThanOrEqual(area.widthPx + 1e-6);
      expect(p.y).toBeGreaterThanOrEqual(-1e-6);
      expect(p.y).toBeLessThanOrEqual(area.heightPx + 1e-6);
    }
  });
});

describe('no network and no images', () => {
  it('makes no network call and loads no image while drawing', () => {
    const g = globalThis as Record<string, unknown>;
    const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'Image', 'createImageBitmap'];
    const originals = names.map((n) => g[n]);
    const spies = names.map((n) => vi.fn(() => { throw new Error(`${n} must not be used`); }));
    names.forEach((n, i) => { g[n] = spies[i]; });
    try {
      for (const [, clip] of clips) draw(clip, 10, AREAS[0], true, true, 0.3, 'x');
    } finally {
      names.forEach((n, i) => {
        if (originals[i] === undefined) delete g[n];
        else g[n] = originals[i];
      });
    }
    for (const s of spies) expect(s).not.toHaveBeenCalled();
  });

  it('keeps network and image APIs out of the renderer source', () => {
    const src = Object.values(rendererSource).join('\n');
    expect(src.length).toBeGreaterThan(1000);
    for (const token of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'new Image', 'drawImage', 'createImageBitmap', 'http://', 'https://']) {
      expect(src).not.toContain(token);
    }
  });
});
