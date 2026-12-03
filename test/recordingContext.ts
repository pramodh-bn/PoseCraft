// Recording stand-in for CanvasRenderingContext2D, shared by the figure tests (the repository has no jsdom).
// It tracks translate and rotate, so a point drawn inside a local frame is recorded in canvas pixels, samples
// curves and ellipses, and records every path as a list of operations. Any image call throws.

export interface Pt {
  x: number;
  y: number;
  /** Number of clips (other than one that covers the whole area) in force when the point was drawn. */
  clips: number;
}

export interface PathRecord {
  /** Operation names in order, for example ['moveTo', 'lineTo', 'closePath']. */
  ops: string[];
  /** The same path with coordinates in canvas pixels, rounded to 0.01, as one string. Equal strings are the same shape. */
  key: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface EllipseCall {
  /** Centre in canvas pixels. */
  x: number;
  y: number;
  fillStyle: unknown;
  /** Canvas-pixel origin of the innermost translate in force, or null outside a local frame. */
  frame: { x: number; y: number } | null;
}

type Matrix = [number, number, number, number, number, number]; // a b c d e f

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

export class RecordingContext {
  canvas: { width: number; height: number };
  fillStyle: unknown = '#000';
  strokeStyle: unknown = '#000';
  lineWidth = 1;
  globalAlpha = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  font = '';
  textBaseline = '';
  points: Pt[] = [];
  paths: PathRecord[] = [];
  ellipses: EllipseCall[] = [];
  /** Centres of every arc, in canvas pixels. */
  arcs: { x: number; y: number; r: number }[] = [];
  texts: string[] = [];
  /** Canvas-pixel origin of every translate, in call order. */
  translates: { x: number; y: number }[] = [];
  ops = new Map<string, number>();

  private matrix: Matrix = IDENTITY;
  private frame: { x: number; y: number } | null = null;
  private stack: { matrix: Matrix; frame: { x: number; y: number } | null; clips: number; style: [unknown, unknown, number, number] }[] = [];
  private clipCount = 0;
  private lastRect: [number, number, number, number] | null = null;
  private cur: { x: number; y: number } | null = null;
  private pathOps: string[] = [];
  private pathCoords: string[] = [];
  private pathBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };

  constructor(readonly width: number, readonly height: number) {
    this.canvas = { width, height };
  }

  private count(op: string): void {
    this.ops.set(op, (this.ops.get(op) ?? 0) + 1);
  }
  private map(x: number, y: number): { x: number; y: number } {
    const [a, b, c, d, e, f] = this.matrix;
    return { x: a * x + c * y + e, y: b * x + d * y + f };
  }
  private add(x: number, y: number): { x: number; y: number } {
    const g = this.map(x, y);
    this.points.push({ x: g.x, y: g.y, clips: this.clipCount });
    const box = this.pathBox;
    box.minX = Math.min(box.minX, g.x); box.maxX = Math.max(box.maxX, g.x);
    box.minY = Math.min(box.minY, g.y); box.maxY = Math.max(box.maxY, g.y);
    return g;
  }
  private step(op: string, ...local: [number, number][]): void {
    this.count(op);
    this.pathOps.push(op);
    for (const [x, y] of local) {
      const g = this.add(x, y);
      this.pathCoords.push(`${g.x.toFixed(2)},${g.y.toFixed(2)}`);
    }
  }

  save(): void {
    this.count('save');
    this.stack.push({ matrix: this.matrix, frame: this.frame, clips: this.clipCount, style: [this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha] });
  }
  restore(): void {
    this.count('restore');
    const s = this.stack.pop();
    if (!s) return;
    this.matrix = s.matrix;
    this.frame = s.frame;
    this.clipCount = s.clips;
    [this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha] = s.style;
  }
  translate(x: number, y: number): void {
    this.count('translate');
    const [a, b, c, d, e, f] = this.matrix;
    this.matrix = [a, b, c, d, a * x + c * y + e, b * x + d * y + f];
    this.frame = { x: this.matrix[4], y: this.matrix[5] };
    this.translates.push(this.frame);
  }
  rotate(angle: number): void {
    this.count('rotate');
    const [a, b, c, d, e, f] = this.matrix;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    this.matrix = [a * cos + c * sin, b * cos + d * sin, c * cos - a * sin, d * cos - b * sin, e, f];
  }
  setTransform(): void { this.count('setTransform'); }
  clip(): void {
    this.count('clip');
    const r = this.lastRect;
    const whole = r !== null && Math.abs(r[0]) < 1e-6 && Math.abs(r[1]) < 1e-6 && Math.abs(r[2] - this.width) < 1e-6 && Math.abs(r[3] - this.height) < 1e-6;
    if (!whole) this.clipCount += 1; // a clip that covers the whole area cuts nothing, so it does not excuse any point
  }
  beginPath(): void {
    this.count('beginPath');
    this.lastRect = null;
    this.cur = null;
    this.pathOps = [];
    this.pathCoords = [];
    this.pathBox = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  }
  private endPath(): void {
    if (this.pathOps.length === 0) return;
    const { minX, minY, maxX, maxY } = this.pathBox;
    this.paths.push({ ops: this.pathOps.slice(), key: `${this.pathOps.join('|')}#${this.pathCoords.join(';')}`, minX, minY, maxX, maxY });
  }
  closePath(): void { this.count('closePath'); this.pathOps.push('closePath'); }
  moveTo(x: number, y: number): void { this.step('moveTo', [x, y]); this.cur = { x, y }; }
  lineTo(x: number, y: number): void { this.step('lineTo', [x, y]); this.cur = { x, y }; }
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): void {
    const from = this.cur ?? { x, y };
    this.step('quadraticCurveTo', [x, y]);
    // The curve lies between its end points and its control point; sample it instead of trusting the control point.
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      this.add((1 - t) * (1 - t) * from.x + 2 * (1 - t) * t * cx + t * t * x, (1 - t) * (1 - t) * from.y + 2 * (1 - t) * t * cy + t * t * y);
    }
    this.cur = { x, y };
  }
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): void {
    const from = this.cur ?? { x, y };
    this.step('bezierCurveTo', [x, y]);
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const u = 1 - t;
      this.add(
        u * u * u * from.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
        u * u * u * from.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
      );
    }
    this.cur = { x, y };
  }
  arc(x: number, y: number, r: number): void {
    this.count('arc');
    this.pathOps.push('arc');
    const g = this.map(x, y);
    this.arcs.push({ x: g.x, y: g.y, r });
    for (const [dx, dy] of [[-r, 0], [r, 0], [0, -r], [0, r]]) this.add(x + dx, y + dy);
    this.pathCoords.push(`arc ${g.x.toFixed(2)},${g.y.toFixed(2)},${r.toFixed(2)}`);
  }
  ellipse(x: number, y: number, rx: number, ry: number, rotation: number): void {
    this.count('ellipse');
    this.pathOps.push('ellipse');
    const g = this.map(x, y);
    this.ellipses.push({ x: g.x, y: g.y, fillStyle: this.fillStyle, frame: this.frame });
    for (let i = 0; i < 16; i++) {
      const t = (i / 16) * Math.PI * 2;
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      this.add(x + ex * Math.cos(rotation) - ey * Math.sin(rotation), y + ex * Math.sin(rotation) + ey * Math.cos(rotation));
    }
    this.pathCoords.push(`ellipse ${g.x.toFixed(2)},${g.y.toFixed(2)},${rx.toFixed(2)},${ry.toFixed(2)}`);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.count('rect');
    this.lastRect = [x, y, w, h];
    this.pathOps.push('rect');
    // A rectangle over the whole area is the clip that keeps drawing on the canvas, not a part of a figure.
    const whole = Math.abs(x) < 1e-6 && Math.abs(y) < 1e-6 && Math.abs(w - this.width) < 1e-6 && Math.abs(h - this.height) < 1e-6;
    if (!whole) for (const [px, py] of [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]) this.add(px, py);
    this.pathCoords.push(`rect ${x.toFixed(2)},${y.toFixed(2)},${w.toFixed(2)},${h.toFixed(2)}`);
  }
  fill(): void { this.count('fill'); this.endPath(); }
  stroke(): void { this.count('stroke'); this.endPath(); }
  clearRect(): void { this.count('clearRect'); }
  // fillRect is the background fill and the over-sized fabric fills that a clip cuts to a panel, so it records no point.
  fillRect(): void { this.count('fillRect'); }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.count('strokeRect');
    this.points.push({ x, y, clips: this.clipCount }, { x: x + w, y: y + h, clips: this.clipCount });
  }
  fillText(text: string): void { this.count('fillText'); this.texts.push(text); }
  setLineDash(): void { this.count('setLineDash'); }
  // Image-related methods: any use is a test failure (no image loading).
  drawImage(): void { throw new Error('drawImage is not allowed'); }
  createPattern(): void { throw new Error('createPattern is not allowed'); }
  putImageData(): void { throw new Error('putImageData is not allowed'); }

  asCtx(): CanvasRenderingContext2D {
    return this as unknown as CanvasRenderingContext2D;
  }
  /** Points drawn outside any clip that cuts the drawing (a clip over the whole area does not count). */
  uncut(maxClips = 0): Pt[] {
    return this.points.filter((p) => p.clips <= maxClips);
  }
}






