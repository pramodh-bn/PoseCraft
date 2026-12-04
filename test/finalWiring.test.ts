// Task 9.6: the final release changes wired into the page (Requirements 44.1, 44.2, 44.15, 44.17, 45.3, 45.4,
// 46.1, 46.3, 46.5, 46.6, 47.3, 48.6, 48.7, 49.6, 49.10, 50.4), driven through the fake DOM.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, FakeElement } from './fakeDom';
import { appClip } from './figureFixtures';
import { installNoNetwork, type NoNetworkHandle } from './noNetwork';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';
import { createBlendPage, type BlendPage } from '../src/ui/blendPage';
import { drawSkeletonFigure } from '../src/ui/skeletonFigure';
import { mountSharePanel, type SharePanelHost } from '../src/ui/sharePanel';
import type { RecorderOptions, RecordingFormat } from '../src/share/recorder';
import type { RecordWindow } from '../src/share/recordWindow';

vi.mock('../src/ui/skeletonFigure', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/skeletonFigure')>();
  return { ...actual, drawSkeletonFigure: vi.fn(actual.drawSkeletonFigure) };
});
vi.mock('../src/extract/loadVideo', () => ({
  loadVideo: vi.fn(async () => ({ duration: 2.1, videoWidth: 640, videoHeight: 360 })),
  releaseVideo: vi.fn(),
}));

const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as { readFileSync(p: URL, enc: 'utf8'): string };
const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

describe('page title (task 9.6)', () => {
  it('is "PoseCraft"', () => {
    expect(indexHtml).toMatch(/<title>PoseCraft<\/title>/);
    expect(indexHtml).not.toContain('Blend Test Page</title>');
  });
  it('has the trim note lines next to both clip statuses', () => {
    expect(indexHtml).toContain('id="trim-note-a"');
    expect(indexHtml).toContain('id="trim-note-b"');
  });
});

describe('blend page: in-between frames, beat style and notes', () => {
  let dom: ReturnType<typeof installFakeDom>;
  let page: BlendPage;
  let frame: ((t: number) => void) | null;
  const el = (id: string): FakeElement => dom.byId('app').querySelector(`#${id}`);
  const audioEl = (id: string): FakeElement => el('audio-panel').querySelector(`#${id}`);
  const spy = vi.mocked(drawSkeletonFigure);
  const clipA = appClip(sampleA, 'a.json');
  const clipB = appClip(sampleB, 'b.json');

  beforeEach(() => {
    dom = installFakeDom();
    frame = null;
    (globalThis as unknown as { requestAnimationFrame: (cb: (t: number) => void) => number }).requestAnimationFrame = (cb) => { frame = cb; return 1; };
    spy.mockClear();
    page = createBlendPage(dom.byId('app') as unknown as HTMLElement, () => ({ a: null, b: null }), { audioSupported: () => false });
    page.show(clipA, clipB);
  });
  afterEach(() => { page.clear(); dom.uninstall(); });

  /** The pose the A view drew in the last animation frame (first of the three draw calls). */
  const lastAPose = () => spy.mock.calls[spy.mock.calls.length - 3][1];

  it('draws an in-between pose while playing and the exact Pose_Frame when paused or scrubbed (49.1, 49.6)', () => {
    frame?.(1000);
    el('btn-play').dispatch('click');
    spy.mockClear();
    frame?.(1016); // 16 ms into the first frame interval: a fractional position
    const mid = lastAPose();
    expect(mid).not.toBe(clipA.frames[0]);
    expect(mid).not.toBe(clipA.frames[1]);
    el('btn-pause').dispatch('click');
    frame?.(1024);
    expect(lastAPose()).toBe(clipA.frames[0]); // paused: the exact frame
    el('scrub').valueAsNumber = 40;
    el('scrub').dispatch('input');
    frame?.(1032);
    expect(lastAPose()).toBe(clipA.frames[40]);
  });

  it('shows an integer frame readout while playing between frames (49.10)', () => {
    frame?.(1000);
    el('btn-play').dispatch('click');
    frame?.(1016);
    frame?.(1030);
    expect(el('frame-readout').textContent).toMatch(/^ frame \d+ \/ \d+ \(playing\)$/);
    expect(el('scrub').value).toMatch(/^\d+$/);
  });

  it('has the Beat style select with Spooky first and selected, and the Spooky description (44.1, 44.2, 44.15)', () => {
    const html = fs.readFileSync(new URL('../src/ui/audioPanel.ts', import.meta.url), 'utf8');
    expect(html).toMatch(/<label>Beat style\s*<select id="sel-beat-style">\s*<option value="spooky" selected>Spooky<\/option>\s*<option value="classic">Classic<\/option>/);
    expect(audioEl('audio-beat-note').textContent).toContain('Spooky: a generated gothic organ piece with pumping bass and heavy drums.');
    audioEl('sel-beat-style').value = 'classic';
    audioEl('sel-beat-style').dispatch('change');
    expect(audioEl('audio-beat-note').textContent).toContain('simple generated drum loop');
    audioEl('sel-beat-style').value = 'spooky';
    audioEl('sel-beat-style').dispatch('change');
    expect(audioEl('audio-beat-note').textContent).toContain('Spooky');
  });

  it('shows the figure note for the Skeleton figure only (50.4)', () => {
    const src = fs.readFileSync(new URL('../src/ui/blendPage.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/id="figure-note"[^>]*>Fingers and toes are drawn, not tracked\./);
    expect(el('figure-note').hidden).toBe(false);
    el('btn-figure').dispatch('click'); // Frankenstein
    expect(el('figure-note').hidden).toBe(true);
    el('btn-figure').dispatch('click'); // Stick
    el('btn-figure').dispatch('click'); // Skeleton
    expect(el('figure-note').hidden).toBe(false);
  });

});

describe('share panel: record windows (45, 46, 49.11)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  beforeEach(() => { dom = installFakeDom(); });
  afterEach(() => dom.uninstall());
  const WEBM: RecordingFormat = { container: 'WebM', extension: 'webm', mimeType: 'video/webm' };
  const canvas = {
    width: 360,
    height: 640,
    captureStream: () => ({ getVideoTracks: () => [{ stop() {} }] }),
  } as unknown as HTMLCanvasElement;

  function setup(position: number, output = 40) {
    const restarts: number[] = [];
    const windows: (RecordWindow | null)[] = [];
    const created: RecorderOptions[] = [];
    const host: SharePanelHost = {
      canvas,
      outputLengthSeconds: () => output,
      blocker: () => null,
      openAudioTap: () => ({ destination: {} as MediaStreamAudioDestinationNode, release: () => {} }),
      audioClockMs: () => 0,
      restartPlayback: (s) => { restarts.push(s); },
      lockControls: () => {},
      transitionStartSeconds: () => 18,
      transitionEndSeconds: () => 20,
      positionSeconds: () => position,
      onWindowChange: (w) => { windows.push(w); },
    };
    const root = new FakeElement();
    mountSharePanel(root as unknown as HTMLElement, host, {
      support: { supported: true, formats: [WEBM] },
      createRecorder: (_c, _d, _m, options) => {
        created.push(options);
        return { start: () => options.restartPlayback?.(options.window?.startSeconds ?? 0), stop() {}, cancel() {}, onProgress() {}, onComplete() {}, onError() {} };
      },
    });
    return { root, restarts, windows, created };
  }

  it('reports the centred window, the fps and the window to the page (45.3, 45.4, 49.12)', () => {
    const { root, windows } = setup(5);
    expect(root.querySelector('#share-window-readout').textContent)
      .toBe('Record window 8.0 s to 28.0 s (20.0 s): 10.0 s before the cut, 8.0 s after the transition. Record from here: 5.0 s to 25.0 s (20.0 s).');
    expect(root.querySelector('#share-fps').textContent).toBe('Recording at 60 frames per second');
    expect(windows[windows.length - 1]).toMatchObject({ startSeconds: 8, endSeconds: 28 });
  });

  it('Record uses the centred window and Record from here the window from the position (45.5, 46.1, 46.5)', () => {
    const a = setup(5);
    a.root.querySelector('#btn-record').dispatch('click');
    expect(a.created[0].window).toEqual({ startSeconds: 8, endSeconds: 28 });
    expect(a.created[0].captureFps).toBe(60);
    expect(a.restarts).toEqual([8]);
    const b = setup(30);
    b.root.querySelector('#btn-record-here').dispatch('click');
    expect(b.created[0].window).toEqual({ startSeconds: 30, endSeconds: 40 });
    expect(b.restarts).toEqual([30]);
  });

  it('disables Record from here when less than a second is left, with a note (46.4)', () => {
    const { root } = setup(39.5);
    expect(root.querySelector('#btn-record-here').disabled).toBe(true);
    expect(root.querySelector('#btn-record').disabled).toBe(false);
    expect(root.querySelector('#share-record-note').textContent).toMatch(/at least 1 second/);
    expect(root.querySelector('#share-window-readout').textContent).toContain('Record from here: too short');
  });

  it('disables both record buttons while recording (46.6)', () => {
    const { root } = setup(5);
    root.querySelector('#btn-record-here').dispatch('click');
    expect(root.querySelector('#btn-record').disabled).toBe(true);
    expect(root.querySelector('#btn-record-here').disabled).toBe(true);
  });
});

describe('main: delegate, trim notes and the short-video check (47.3, 48.6, 48.7)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  let net: NoNetworkHandle | null = null;
  beforeEach(() => { dom = installFakeDom(); });
  afterEach(() => { net?.restore(); net = null; dom.uninstall(); });

  it('formats the delegate and the trim note', async () => {
    vi.resetModules();
    const main = await import('../src/main');
    expect(main.delegateLabel({ delegate: 'GPU', fallbackCause: null })).toBe(' (GPU)');
    expect(main.delegateLabel({ delegate: 'CPU', fallbackCause: 'no WebGL' })).toBe(' (CPU, GPU unavailable: no WebGL)');
    expect(main.trimNoteText('A', { startSeconds: 41.2, endSeconds: 56.2, sourceSeconds: 56.2, trimmed: true }))
      .toBe('Clip A trimmed: using 41.2 s to 56.2 s of a 56.2 s video');
    expect(main.trimNoteText('B', { startSeconds: 0, endSeconds: 9.1, sourceSeconds: 9.1, trimmed: false }))
      .toBe('Clip B: whole video used (9.1 s, not trimmed)');
  });

  it('rejects a video under 3 s and keeps the previous Clip', async () => {
    const files: Record<string, string> = { '/samples/a.json': sampleA, '/samples/b.json': sampleB };
    net = installNoNetwork({ respond: (url) => (url in files ? new Response(files[url], { status: 200 }) : new Response('', { status: 404 })) });
    (globalThis as unknown as { URL: unknown }).URL = Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    vi.resetModules();
    const main = await import('../src/main');
    dom.byId('sample-button').dispatch('click');
    for (let i = 0; i < 500 && !main.state.blendingEnabled; i++) await new Promise((r) => setTimeout(r, 10));
    expect(main.state.blendingEnabled).toBe(true);
    expect(dom.byId('trim-note-a').textContent).toBe('Sample clip, not trimmed');
    const before = main.state.clipA;
    const input = dom.byId('file-a');
    input.files = [new File([new Uint8Array([1])], 'short.mp4', { type: 'video/mp4' })];
    input.dispatch('change');
    for (let i = 0; i < 200 && !dom.byId('error-a').textContent; i++) await new Promise((r) => setTimeout(r, 10));
    expect(dom.byId('error-a').textContent).toBe('Clip A: short.mp4 is 2.1 s long. The minimum is 3 s.');
    expect(main.state.clipA).toBe(before);
    expect(main.state.blendingEnabled).toBe(true);
  }, 30000);
});
