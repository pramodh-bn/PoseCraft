// Follow-camera vertical offset tests (mashup-video task 7.4; Requirements 43.10, 43.11, 43.12, 43.13).
// Property 19: a constant hip height gives a Hip_Bounce of 0 and the pelvis at 50 percent of the height;
// otherwise the pelvis sits at 50 percent plus the Hip_Bounce times the height, before keepInside.
import { describe, expect, it } from 'vitest';
import type { FrameSource } from '../src/blend/types';
import { drawStickFigure, projectPose } from '../src/ui/canvasView';
import { computeDepthCue, figureAnchor, hipBounceOf, keepInside, medianHipY } from '../src/ui/projection';
import { AREAS, clipB, SAMPLE_CLIPS, sampleFrames, scaleFor, syntheticClip } from './figureFixtures';
import { RecordingContext } from './recordingContext';

describe('Property 19: Follow-camera vertical offset', () => {
  it('gives a bounce of 0 and the pelvis at 50 percent of the height for a constant hip height', () => {
    const clip = syntheticClip(20, (f, i) => {
      f.hipScreen = { x: 0.2 + 0.03 * i, y: 0.37 }; // x moves, y does not
    });
    const median = medianHipY(clip.frames, clip.sources);
    expect(median).toBeCloseTo(0.37, 12);
    for (const area of AREAS) {
      const scale = scaleFor(clip, area);
      for (let i = 0; i < clip.frames.length; i++) {
        const bounce = hipBounceOf(clip.frames[i], median);
        expect(bounce).toBeCloseTo(0, 12);
        const pelvis = projectPose(clip.frames[i], scale, area, true, bounce).pelvis;
        expect(pelvis.x).toBeCloseTo(area.widthPx / 2, 9);
        expect(pelvis.y).toBeCloseTo(0.5 * area.heightPx, 9);
      }
    }
  });

  it('places the pelvis at 50 percent plus the Hip_Bounce times the height, before keepInside, on the sample pair', () => {
    let seenBounce = 0;
    for (const [, clip] of SAMPLE_CLIPS) {
      const median = medianHipY(clip.frames, clip.sources);
      for (const area of AREAS) {
        const scale = scaleFor(clip, area);
        for (const i of sampleFrames(clip)) {
          const bounce = hipBounceOf(clip.frames[i], median);
          seenBounce = Math.max(seenBounce, Math.abs(bounce));
          expect(bounce).toBeCloseTo(clip.frames[i].hipScreen.y - median, 12);
          const raw = projectPose(clip.frames[i], scale, area, true, bounce);
          expect(raw.pelvis.x).toBeCloseTo(area.widthPx / 2, 9);
          expect(raw.pelvis.y).toBeCloseTo(area.heightPx * (0.5 + bounce), 9);
          expect(figureAnchor(clip.frames[i].hipScreen, area, true, bounce).y).toBeCloseTo(area.heightPx * (0.5 + bounce), 9);
        }
      }
    }
    expect(seenBounce).toBeGreaterThan(0.01); // the sample dancers really bounce
  });

  it('draws the pelvis at that position when keepInside leaves it alone, and keeps every joint inside when it does not', () => {
    for (const area of AREAS) {
      const scale = scaleFor(clipB, area);
      const median = medianHipY(clipB.frames, clipB.sources);
      for (const i of sampleFrames(clipB)) {
        const bounce = hipBounceOf(clipB.frames[i], median);
        const raw = projectPose(clipB.frames[i], scale, area, true, bounce);
        const kept = keepInside(raw, raw.pelvis, area);
        const ctx = new RecordingContext(area.widthPx, area.heightPx);
        drawStickFigure(ctx.asCtx(), clipB.frames[i], area, scale, false, true, undefined, {
          depth: computeDepthCue(clipB.frames, clipB.sources, i),
          hipBounce: bounce,
        });
        // With a depth cue the first dot is the pelvis.
        expect(ctx.arcs[0].x).toBeCloseTo(kept.pelvis.x, 6);
        expect(ctx.arcs[0].y).toBeCloseTo(kept.pelvis.y, 6);
        const moved = Math.hypot(kept.pelvis.x - raw.pelvis.x, kept.pelvis.y - raw.pelvis.y);
        if (moved === 0) expect(ctx.arcs[0].y).toBeCloseTo(area.heightPx * (0.5 + bounce), 6);
        for (const name of Object.keys(kept) as (keyof typeof kept)[]) {
          expect(kept[name].x).toBeGreaterThanOrEqual(0.02 * area.widthPx - 1e-6);
          expect(kept[name].x).toBeLessThanOrEqual(0.98 * area.widthPx + 1e-6);
          expect(kept[name].y).toBeGreaterThanOrEqual(0.02 * area.heightPx - 1e-6);
          expect(kept[name].y).toBeLessThanOrEqual(0.98 * area.heightPx + 1e-6);
        }
      }
    }
  });

  it('follows the hip: a higher hip y gives a lower pelvis on the canvas', () => {
    const clip = syntheticClip(3, (f, i) => { f.hipScreen = { x: 0.5, y: [0.45, 0.5, 0.56][i] }; });
    const median = medianHipY(clip.frames, clip.sources);
    const area = AREAS[0];
    const ys = clip.frames.map((f) => projectPose(f, scaleFor(clip, area), area, true, hipBounceOf(f, median)).pelvis.y);
    expect(ys[0]).toBeLessThan(ys[1]);
    expect(ys[1]).toBeLessThan(ys[2]);
    expect(ys[1]).toBeCloseTo(0.5 * area.heightPx, 9); // the median frame sits on the 50 percent line
  });

  it('ignores the bounce when Follow_Camera is off, and defaults to a bounce of 0', () => {
    const area = AREAS[0];
    const pose = clipB.frames[10];
    const scale = scaleFor(clipB, area);
    const off = projectPose(pose, scale, area, false, 0.2).pelvis;
    expect(off.x).toBeCloseTo(pose.hipScreen.x * area.widthPx, 9);
    expect(off.y).toBeCloseTo(pose.hipScreen.y * area.heightPx, 9);
    expect(projectPose(pose, scale, area, true).pelvis).toEqual(projectPose(pose, scale, area, true, 0).pelvis);
    expect(figureAnchor(pose.hipScreen, area, true)).toEqual({ x: area.widthPx / 2, y: area.heightPx / 2 });
  });

  it('leaves unfilled frames out of the Median_Hip_Y, and gives 0.5 when none is usable', () => {
    const clip = syntheticClip(5, (f, i) => { f.hipScreen = { x: 0.5, y: i === 2 ? 0.95 : 0.4 }; });
    const sources: FrameSource[] = ['detected', 'detected', 'unfilled', 'detected', 'detected'];
    expect(medianHipY(clip.frames, sources)).toBeCloseTo(0.4, 12);
    expect(medianHipY(clip.frames, sources.map((): FrameSource => 'unfilled'))).toBe(0.5);
  });
});
