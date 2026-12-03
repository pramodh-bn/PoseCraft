// Figure_Style_Toggle tests (mashup-video task 7.4; Requirements 43.4, 43.5, 43.6, 43.7, 24.4).
// Drives createBlendPage under the fake DOM. The three renderers are wrapped so each call still runs the
// real drawing code while the test sees which style each of the A, B, blend and comparison views used.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, type FakeElement } from './fakeDom';
import { appClip } from './figureFixtures';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';
import { createBlendPage, type BlendPage } from '../src/ui/blendPage';
import { drawStickFigure } from '../src/ui/canvasView';
import { drawFrankensteinFigure } from '../src/ui/frankensteinFigure';
import { drawSkeletonFigure } from '../src/ui/skeletonFigure';
import type { Clip } from '../src/blend/types';

vi.mock('../src/ui/skeletonFigure', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/skeletonFigure')>();
  return { ...actual, drawSkeletonFigure: vi.fn(actual.drawSkeletonFigure) };
});
vi.mock('../src/ui/frankensteinFigure', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/frankensteinFigure')>();
  return { ...actual, drawFrankensteinFigure: vi.fn(actual.drawFrankensteinFigure) };
});
vi.mock('../src/ui/canvasView', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/canvasView')>();
  return { ...actual, drawStickFigure: vi.fn(actual.drawStickFigure) };
});

// vitest stubs CSS imports, so the stylesheet is read from disk. The project has no @types/node, so Node modules are typed here.
const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as { readFileSync(p: URL, enc: 'utf8'): string };
const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const markupSource = import.meta.glob('../src/ui/blendPage.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const spies = {
  skeleton: vi.mocked(drawSkeletonFigure),
  frankenstein: vi.mocked(drawFrankensteinFigure),
  stick: vi.mocked(drawStickFigure),
};
const LABEL = { skeleton: 'Figure: Skeleton', frankenstein: 'Figure: Frankenstein', stick: 'Figure: Stick figure' } as const;
const calls = (): Record<keyof typeof spies, number> => ({
  skeleton: spies.skeleton.mock.calls.length,
  frankenstein: spies.frankenstein.mock.calls.length,
  stick: spies.stick.mock.calls.length,
});

describe('Figure_Style_Toggle', () => {
  let dom: ReturnType<typeof installFakeDom>;
  let page: BlendPage;
  let clipA: Clip;
  let clipB: Clip;
  let frame: ((t: number) => void) | null;

  const btn = (): FakeElement => dom.byId('app').querySelector('#btn-figure');
  const el = (id: string): FakeElement => dom.byId('app').querySelector(`#${id}`);
  const audioEl = (id: string): FakeElement => el('audio-panel').querySelector(`#${id}`);
  /** Runs the animation frame the page asked for, which draws when the page is dirty. */
  const runFrame = (): void => { frame?.(1000); };
  const press = (): void => btn().dispatch('click');
  /** Everything the toggle must leave alone: playback readout and position, Transition_Settings, Audio_Source. */
  const untouched = (): Record<string, unknown> => ({
    readout: el('frame-readout').textContent,
    scrub: el('scrub').value,
    scrubMax: el('scrub').max,
    start: el('in-start').value,
    length: el('in-length').value,
    bStart: el('in-bstart').value,
    settings: el('settings-readout').textContent,
    audioSource: audioEl('sel-audio-source').value,
    audioActive: audioEl('audio-active').textContent,
    cutStyle: el('sel-cut-style').value,
    follow: el('chk-follow').checked,
  });

  beforeEach(() => {
    dom = installFakeDom();
    frame = null;
    (globalThis as unknown as { requestAnimationFrame: (cb: (t: number) => void) => number }).requestAnimationFrame = (cb) => { frame = cb; return 1; };
    for (const s of Object.values(spies)) s.mockClear();
    clipA = appClip(sampleA, 'a.json');
    clipB = appClip(sampleB, 'b.json');
    page = createBlendPage(dom.byId('app') as unknown as HTMLElement, () => ({ a: null, b: null }), {
      audioSupported: () => false,
    });
    page.show(clipA, clipB);
  });
  afterEach(() => {
    page.clear();
    dom.uninstall();
  });

  it('draws the A, B and blend views as Skeleton figures by default', () => {
    runFrame();
    expect(calls()).toEqual({ skeleton: 3, frankenstein: 0, stick: 0 });
  });

  it('starts as a native button labelled with the Skeleton style and a visible focus ring', () => {
    const src = Object.values(markupSource).join('\n');
    expect(src).toMatch(/<button id="btn-figure" type="button"[^>]*data-figure-style="skeleton"[^>]*>Figure: Skeleton<\/button>/);
    expect(css).toMatch(/\.figure-style:focus-visible[^{]*\{[^}]*outline:\s*2px solid/);
  });

  it('cycles Skeleton, Frankenstein, Stick figure, Skeleton and names the style on the button', () => {
    runFrame();
    const seen: string[] = [];
    for (const style of ['frankenstein', 'stick', 'skeleton', 'frankenstein'] as const) {
      const before = calls();
      press();
      seen.push(btn().textContent);
      expect(btn().dataset.figureStyle).toBe(style);
      expect(btn().textContent).toBe(LABEL[style]);
      // The press redraws all three views at once, in the new style only.
      const after = calls();
      for (const s of Object.keys(spies) as (keyof typeof spies)[]) expect(after[s] - before[s]).toBe(s === style ? 3 : 0);
    }
    expect(seen).toEqual([LABEL.frankenstein, LABEL.stick, LABEL.skeleton, LABEL.frankenstein]);
  });

  it('redraws at once inside the press, from the held frame, and leaves a later animation frame in the same style', () => {
    runFrame();
    press(); // Frankenstein
    const afterPress = calls();
    expect(afterPress.frankenstein).toBe(3); // drawn inside the click handler, not at the next animation frame
    runFrame();
    expect(calls().skeleton).toBe(afterPress.skeleton);
  });

  it('leaves the playback position, Transition_Settings and Audio_Source unchanged when paused at a scrubbed frame', () => {
    runFrame();
    el('scrub').valueAsNumber = 50;
    el('scrub').dispatch('input');
    runFrame();
    const before = untouched();
    expect(before.readout).toContain('frame 50 /');
    expect(before.readout).toContain('(paused)');
    for (let k = 0; k < 4; k++) {
      press();
      expect(untouched()).toEqual(before);
    }
  });

  it('leaves the state unchanged while playing too', () => {
    runFrame();
    el('btn-play').dispatch('click');
    runFrame();
    const before = untouched();
    expect(before.readout).toContain('(playing)');
    press();
    press();
    expect(untouched()).toEqual(before);
  });

  it('redraws every panel of the Comparison_View in the same style', () => {
    el('btn-view-compare').dispatch('click');
    runFrame();
    expect(calls().skeleton).toBeGreaterThanOrEqual(3);
    for (const style of ['frankenstein', 'stick', 'skeleton'] as const) {
      const before = calls();
      press();
      const after = calls();
      for (const s of Object.keys(spies) as (keyof typeof spies)[]) expect(after[s] - before[s]).toBe(s === style ? 3 : 0);
    }
  });

  it('keeps the chosen style when the view switches between Clips and Compare cuts', () => {
    press(); // Frankenstein
    el('btn-view-compare').dispatch('click');
    const before = calls();
    runFrame();
    const after = calls();
    expect(after.frankenstein - before.frankenstein).toBe(3);
    expect(after.skeleton).toBe(before.skeleton);
    expect(btn().textContent).toBe(LABEL.frankenstein);
  });
});



