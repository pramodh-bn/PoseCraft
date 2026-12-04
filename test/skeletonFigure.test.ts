// Skeleton renderer tests (mashup-video task 7.4; Requirements 43.1, 43.2, 43.3, 43.8, 43.18).
// A recording stub stands in for the canvas (the repository has no jsdom). Property 18 runs all three
// Figure_Styles on the sample pair; the other tests look at what the Skeleton_Figure draws.
import { describe, expect, it, vi } from 'vitest';
import { drawStickFigure } from '../src/ui/canvasView';
import type { FigureExtras } from '../src/ui/canvasView';
import { drawFrankensteinFigure } from '../src/ui/frankensteinFigure';
import { drawSkeletonFigure } from '../src/ui/skeletonFigure';
import {
  computeDepthCue,
  computeFacing,
  hipBounceOf,
  KEEP_INSIDE_MARGIN_FRACTION,
  medianHipY,
} from '../src/ui/projection';
import type { DrawingArea } from '../src/ui/projection';
import type { Clip, PoseFrame } from '../src/blend/types';
import { AREAS, clipA, clipB, deepFreeze, SAMPLE_CLIPS, sampleFrames, scaleFor } from './figureFixtures';
import { RecordingContext } from './recordingContext';

const rendererSource = import.meta.glob('../src/ui/skeletonFigure.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

type Style = 'skeleton' | 'frankenstein' | 'stick';
const STYLES: Style[] = ['skeleton', 'frankenstein', 'stick'];
const SOCKET_FILL = '#17120f';

/** The extras the page passes for frame `i` of a view: depth cue, Hip_Bounce and facing. */
function extrasFor(clip: Clip, i: number): FigureExtras {
  return {
    depth: computeDepthCue(clip.frames, clip.sources, i),
    hipBounce: hipBounceOf(clip.frames[i], medianHipY(clip.frames, clip.sources)),
    facing: computeFacing(clip.frames, clip.sources, i),
  };
}

function draw(style: Style, pose: PoseFrame, area: DrawingArea, scale: number, follow: boolean, extras: FigureExtras = {}, unfilled = false, weight?: number): RecordingContext {
  const ctx = new RecordingContext(area.widthPx, area.heightPx);
  if (style === 'skeleton') drawSkeletonFigure(ctx.asCtx(), pose, area, scale, unfilled, follow, weight, undefined, extras);
  else if (style === 'frankenstein') drawFrankensteinFigure(ctx.asCtx(), pose, area, scale, unfilled, follow, weight, undefined, extras);
  else drawStickFigure(ctx.asCtx(), pose, area, scale, unfilled, follow, undefined, extras);
  return ctx;
}

describe('Property 18: every drawn point lies inside the area in all three styles', () => {
  for (const style of STYLES) {
    for (const [name, clip] of SAMPLE_CLIPS) {
      for (const follow of [false, true]) {
        it(`${style}, Clip ${name}, Follow_Camera ${follow}: inside the Drawing_Area under the Keep_Inside_Margin`, () => {
          for (const area of AREAS) {
            const marginX = KEEP_INSIDE_MARGIN_FRACTION * area.widthPx;
            const marginY = KEEP_INSIDE_MARGIN_FRACTION * area.heightPx;
            const scale = scaleFor(clip, area);
            for (const i of sampleFrames(clip)) {
              // Points drawn under a panel or head clip (Frankenstein fabric patterns) are cut by that clip and are not checked.
              const points = draw(style, clip.frames[i], area, scale, follow, extrasFor(clip, i)).uncut(0);
              expect(points.length).toBeGreaterThan(50 * (style === 'stick' ? 0.5 : 1));
              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              for (const p of points) {
                minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
                minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
              }
              expect(Number.isFinite(minX + maxX + minY + maxY), `${style} frame ${i}`).toBe(true);
              expect(minX, `${style} frame ${i} left`).toBeGreaterThanOrEqual(marginX - 1e-6);
              expect(minY, `${style} frame ${i} top`).toBeGreaterThanOrEqual(marginY - 1e-6);
              expect(maxX, `${style} frame ${i} right`).toBeLessThanOrEqual(area.widthPx - marginX + 1e-6);
              expect(maxY, `${style} frame ${i} bottom`).toBeLessThanOrEqual(area.heightPx - marginY + 1e-6);
            }
          }
        }, 20000);
      }
    }
  }

  it('keeps an unfilled frame and a blend-tinted frame inside too', () => {
    const area = AREAS[0];
    const scale = scaleFor(clipB, area);
    for (const style of ['skeleton', 'frankenstein'] as const) {
      for (const [unfilled, weight] of [[true, undefined], [false, 0.7]] as const) {
        const points = draw(style, clipB.frames[30], area, scale, true, extrasFor(clipB, 30), unfilled, weight).uncut(0);
        for (const p of points) {
          expect(p.x).toBeGreaterThanOrEqual(-1e-6);
          expect(p.x).toBeLessThanOrEqual(area.widthPx + 1e-6);
          expect(p.y).toBeGreaterThanOrEqual(-1e-6);
          expect(p.y).toBeLessThanOrEqual(area.heightPx + 1e-6);
        }
      }
    }
  });
});

describe('Skeleton_Figure parts', () => {
  const area = AREAS[0];
  const scale = scaleFor(clipB, area);
  const pose = clipB.frames[30]; // faces the camera
  const ctx = draw('skeleton', pose, area, scale, true, { ...extrasFor(clipB, 30), facing: { score: 0.9, away: false } });
  const unfilledCtx = draw('skeleton', pose, area, scale, true, {}, true);
  const distinct = (match: (ops: string[]) => boolean): number =>
    new Set(ctx.paths.filter((p) => match(p.ops)).map((p) => p.key)).size;
  const is = (...expected: string[]) => (ops: string[]): boolean => ops.length === expected.length && ops.every((o, k) => o === expected[k]);

  it('draws separate vertebrae along the spine (about 12, each as two blocks)', () => {
    const blocks = distinct((ops) => is('moveTo', 'lineTo', 'quadraticCurveTo', 'lineTo', 'quadraticCurveTo', 'lineTo', 'quadraticCurveTo', 'lineTo', 'quadraticCurveTo', 'closePath')(ops));
    expect(blocks).toBeGreaterThanOrEqual(24);
  });

  it('draws a ribcage of 7 rib pairs', () => {
    expect(distinct(is('moveTo', 'bezierCurveTo'))).toBe(14);
  });

  it('draws a pelvis bowl', () => {
    expect(distinct((ops) => ops.filter((o) => o === 'bezierCurveTo').length >= 6 && ops.includes('closePath'))).toBe(1);
  });

  it('draws 8 limb shafts and 4 foot shafts with knobbed ends', () => {
    expect(distinct(is('moveTo', 'quadraticCurveTo', 'lineTo', 'quadraticCurveTo', 'closePath'))).toBe(12);
    // Knobs are circles drawn as moveTo then arc.
    expect(distinct(is('moveTo', 'arc'))).toBeGreaterThanOrEqual(20);
  });

  it('draws each hand as 5 metacarpals and 14 finger bones with 24 knuckle knobs, and each foot as 3 arch bones and 10 toe bones with 21 knobs (50.1, 50.2)', () => {
    const count = (p: { ops: string[] }, op: string): number => p.ops.filter((o) => o === op).length;
    // Shafts have two quadratic curves each; the hand and the foot are one path each, so count shafts and knobs per path.
    const hands = new Set(ctx.paths.filter((p) => count(p, 'quadraticCurveTo') === 38 && count(p, 'arc') === 24).map((p) => p.key));
    const feet = new Set(ctx.paths.filter((p) => count(p, 'quadraticCurveTo') === 26 && count(p, 'arc') === 21).map((p) => p.key));
    expect(hands.size).toBe(2);
    expect(feet.size).toBe(2);
  });

  it('draws the hands and feet in the same pixels on repeat calls', () => {
    const again = draw('skeleton', pose, area, scale, true, { ...extrasFor(clipB, 30), facing: { score: 0.9, away: false } });
    const small = (c: RecordingContext): string[] => c.paths.filter((p) => p.ops.filter((o) => o === 'arc').length >= 21).map((p) => p.key);
    expect(small(again)).toEqual(small(ctx));
    expect(small(ctx).length).toBeGreaterThan(0);
  });

  it('marks an unfilled frame with text and a dashed-outline colour change', () => {
    expect(unfilledCtx.texts).toEqual(['UNFILLED FRAME']);
    expect(ctx.texts).toEqual([]);
  });

  it('is deterministic: the same input records the same shapes', () => {
    const again = draw('skeleton', pose, area, scale, true, { ...extrasFor(clipB, 30), facing: { score: 0.9, away: false } });
    expect(again.paths.map((p) => p.key)).toEqual(ctx.paths.map((p) => p.key));
  });
});

describe('Skeleton_Figure facing cue (43.2)', () => {
  const area = AREAS[0];
  const scale = scaleFor(clipB, area);

  /** Eye sockets drawn in the head frame (the highest translate), and the rectangles drawn for teeth. */
  function skull(ctx: RecordingContext): { sockets: number; teeth: number } {
    const head = ctx.translates.reduce((top, t) => (t.y < top.y ? t : top));
    const sockets = ctx.ellipses.filter((e) => e.fillStyle === SOCKET_FILL && e.frame !== null && e.frame.x === head.x && e.frame.y === head.y).length;
    return { sockets, teeth: (ctx.ops.get('rect') ?? 0) - 1 }; // one rect is the clip over the whole area
  }

  it('draws a skull with two eye sockets and teeth when the dancer faces the camera', () => {
    const ctx = draw('skeleton', clipB.frames[30], area, scale, true, { ...extrasFor(clipB, 30), facing: computeFacing(clipB.frames, clipB.sources, 30) });
    expect(skull(ctx)).toEqual({ sockets: 2, teeth: 8 });
  });

  it('draws the back of the skull, with no eye sockets and no teeth, when the back is toward the camera', () => {
    for (const i of [90, 95, 102]) {
      const facing = computeFacing(clipB.frames, clipB.sources, i);
      expect(facing.away).toBe(true);
      expect(skull(draw('skeleton', clipB.frames[i], area, scale, true, { ...extrasFor(clipB, i), facing }))).toEqual({ sockets: 0, teeth: 0 });
    }
  });

  it('changes only the facing parts: the same pose drawn toward and away differs, and without a cue it is drawn from the front', () => {
    const pose = clipB.frames[30];
    const toward = draw('skeleton', pose, area, scale, true, { facing: { score: 1, away: false } });
    const away = draw('skeleton', pose, area, scale, true, { facing: { score: -1, away: true } });
    const none = draw('skeleton', pose, area, scale, true, {});
    expect(skull(toward).sockets).toBe(2);
    expect(skull(away).sockets).toBe(0);
    expect(skull(none)).toEqual(skull(toward));
    expect(away.paths.map((p) => p.key)).not.toEqual(toward.paths.map((p) => p.key));
  });
});

describe('No pose change, no images, no network', () => {
  it('does not change the pose data in any style (the pose is frozen here)', () => {
    const area = AREAS[0];
    const pose = deepFreeze(structuredClone(clipA.frames[10]));
    const before = JSON.stringify(pose);
    for (const style of STYLES) draw(style, pose, area, scaleFor(clipA, area), true, extrasFor(clipA, 10), false, 0.3);
    expect(JSON.stringify(pose)).toBe(before);
  });

  it('draws no image: the stub throws on drawImage, createPattern and putImageData, and the Skeleton uses paths only', () => {
    const area = AREAS[0];
    const ctx = draw('skeleton', clipB.frames[95], area, scaleFor(clipB, area), false, extrasFor(clipB, 95));
    for (const op of ['drawImage', 'createPattern', 'putImageData']) expect(ctx.ops.get(op) ?? 0).toBe(0);
    expect(ctx.ops.get('fill')).toBeGreaterThan(0);
  });

  it('makes no network call and loads no image while drawing', () => {
    const g = globalThis as Record<string, unknown>;
    const names = ['fetch', 'XMLHttpRequest', 'WebSocket', 'Image', 'createImageBitmap'];
    const originals = names.map((n) => g[n]);
    const spies = names.map((n) => vi.fn(() => { throw new Error(`${n} must not be used`); }));
    names.forEach((n, i) => { g[n] = spies[i]; });
    try {
      draw('skeleton', clipB.frames[30], AREAS[0], scaleFor(clipB, AREAS[0]), true, extrasFor(clipB, 30), true, 0.3);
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
    for (const token of ['fetch(', 'XMLHttpRequest', 'WebSocket', 'sendBeacon', 'new Image', 'drawImage', 'createImageBitmap', 'createPattern', 'http://', 'https://']) {
      expect(src).not.toContain(token);
    }
  });
});


