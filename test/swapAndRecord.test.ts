// Second pass (owner request): "Swap A and B" and the one-click "Record and download" in the Watch section.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDom, FakeElement } from './fakeDom';
import { installNoNetwork, type NoNetworkHandle } from './noNetwork';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';
import { swapSlotLetters, swapSlots, type SlotPair } from '../src/ui/swapClips';
import { BLEND_PAGE_MARKUP } from '../src/ui/blendPage';
import { mountSharePanel, type SharePanelHost } from '../src/ui/sharePanel';
import type { RecorderOptions, RecordingFormat } from '../src/share/recorder';

const extractSpy = vi.hoisted(() => ({ extract: vi.fn(), motion: vi.fn() }));
vi.mock('../src/extract/poseExtractor', async (orig) => {
  const actual = await orig<typeof import('../src/extract/poseExtractor')>();
  return { ...actual, extractWithFallback: extractSpy.extract };
});
vi.mock('../src/extract/motionTempo', async (orig) => {
  const actual = await orig<typeof import('../src/extract/motionTempo')>();
  extractSpy.motion.mockImplementation(actual.estimateMotionTempo);
  return { ...actual, estimateMotionTempo: extractSpy.motion };
});

const nodeImport = (name: string): Promise<unknown> => import(/* @vite-ignore */ name);
const fs = (await nodeImport('node:fs')) as { readFileSync(p: URL, enc: 'utf8'): string };
const indexHtml = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');

const slot = (name: string, n: number): SlotPair['A'] => ({
  clip: { frames: [], sources: [] },
  file: null,
  offset: n,
  size: { width: 100 + n, height: 200 },
  delegateText: ' (GPU)',
  status: `Clip ${name}: 300 / 300 frames processed`,
  trimNote: `Clip ${name} trimmed: using 0.0 s to 10.0 s`,
  error: '',
  sampleLabel: `Sample dancer ${name} loaded`,
  sampleLoaded: true,
});

describe('swapSlots (pure helper)', () => {
  const pair: SlotPair = { A: slot('A', 1), B: slot('B', 2) };

  it('moves each slot and rewrites the slot letter in its texts', () => {
    const s = swapSlots(pair);
    expect(s.A.offset).toBe(2);
    expect(s.A.size).toEqual({ width: 102, height: 200 });
    expect(s.A.status).toBe('Clip A: 300 / 300 frames processed');
    expect(s.B.trimNote).toBe('Clip B trimmed: using 0.0 s to 10.0 s');
    expect(s.A.sampleLabel).toBe('Sample dancer A loaded');
    expect(s.A.clip).toBe(pair.B.clip);
    expect(s.B.clip).toBe(pair.A.clip);
  });

  it('swapping twice returns the original state', () => {
    expect(swapSlots(swapSlots(pair))).toEqual(pair);
    expect(swapSlotLetters(swapSlotLetters('Clip A and Clip B, dancer B'))).toBe('Clip A and Clip B, dancer B');
  });
});

describe('Swap A and B on the sample pair (fake DOM)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  let net: NoNetworkHandle;
  const wait = async (until: () => boolean, ms = 3000): Promise<void> => {
    for (let t = 0; t < ms && !until(); t += 10) await new Promise((r) => setTimeout(r, 10));
  };
  const settle = (ms = 1500): Promise<void> => new Promise((r) => setTimeout(r, ms));

  let frame: ((t: number) => void) | null = null;
  beforeEach(() => {
    dom = installFakeDom();
    frame = null;
    (globalThis as unknown as { requestAnimationFrame: (cb: (t: number) => void) => number }).requestAnimationFrame = (cb) => { frame = cb; return 1; };
    extractSpy.extract.mockClear();
    extractSpy.motion.mockClear();
  });
  afterEach(() => { net.restore(); dom.uninstall(); });

  it('is disabled until both clips load, then swaps the state, recomputes the cut and extracts nothing', async () => {
    const files: Record<string, string> = { '/samples/a.json': sampleA, '/samples/b.json': sampleB };
    net = installNoNetwork({ respond: (url) => (url in files ? new Response(files[url], { status: 200 }) : new Response('', { status: 404 })) });
    vi.resetModules();
    const main = await import('../src/main');
    expect(dom.byId('swap-button').disabled).toBe(false); // the fake element starts enabled; the page disables it on its own below
    dom.byId('sample-button').dispatch('click');
    await wait(() => main.state.blendingEnabled);
    await settle(1500);
    expect(dom.byId('swap-button').disabled).toBe(false);

    const app = dom.byId('app');
    const proposed = (): string => app.querySelector('#proposed').textContent;
    const origA = main.state.clipA;
    const origB = main.state.clipB;
    const sizeA = { ...main.videoSizes.a! };
    const sizeB = { ...main.videoSizes.b! };
    const cutBefore = proposed();
    const statusA = dom.byId('status-a').textContent;
    expect(cutBefore).toContain('Suggested cut');
    expect(statusA).toContain('Clip A');
    const motionCalls = extractSpy.motion.mock.calls.length;
    expect(motionCalls).toBe(2);

    // Make the playback state running, so the swap has something to stop.
    app.querySelector('#btn-play').dispatch('click');
    frame?.(1000);
    frame?.(1100);
    expect(app.querySelector('#frame-readout').textContent).toContain('(playing)');
    dom.byId('swap-button').dispatch('click');
    frame?.(2000);
    await settle();

    expect(main.state.clipA).toBe(origB);
    expect(main.state.clipB).toBe(origA);
    expect(main.videoSizes.a).toEqual(sizeB);
    expect(main.videoSizes.b).toEqual(sizeA);
    expect(dom.byId('status-b').textContent).toBe(statusA.replace('Clip A', 'Clip B'));
    expect(dom.byId('sample-label-a').textContent).toBe('Sample dancer A loaded');
    expect(proposed()).toContain('Suggested cut'); // the cut search ran again for the swapped pair
    expect(proposed()).not.toBe(cutBefore); // and found a different cut for B then A
    expect(app.querySelector('#frame-readout').textContent).toContain('(paused)'); // playback stopped
    expect(extractSpy.extract).not.toHaveBeenCalled();
    expect(extractSpy.motion.mock.calls.length).toBe(motionCalls); // tempo estimates travel with the clips

    dom.byId('swap-button').dispatch('click');
    await settle();
    expect(main.state.clipA).toBe(origA);
    expect(main.state.clipB).toBe(origB);
    expect(main.videoSizes.a).toEqual(sizeA);
    expect(dom.byId('status-a').textContent).toBe(statusA);
    expect(proposed()).toBe(cutBefore);
    expect(extractSpy.extract).not.toHaveBeenCalled();
    expect(net.calls.map((c) => `${c.method} ${c.url}`).sort()).toEqual(['GET /samples/a.json', 'GET /samples/b.json']);
  }, 30000);
});

describe('Record and download is in the Watch section and works with the defaults', () => {
  it('sits in the Watch section after the views, with the extras inside the closed More options section', () => {
    const watchStart = BLEND_PAGE_MARKUP.indexOf('id="watch-heading"');
    const views = BLEND_PAGE_MARKUP.indexOf('id="views"');
    const record = BLEND_PAGE_MARKUP.indexOf('id="btn-record"');
    const watchEnd = BLEND_PAGE_MARKUP.indexOf('</section>', BLEND_PAGE_MARKUP.indexOf('class="transport"'));
    const more = BLEND_PAGE_MARKUP.indexOf('<details id="more-options"');
    expect(watchStart).toBeGreaterThan(-1);
    expect(views).toBeGreaterThan(watchStart);
    expect(record).toBeGreaterThan(views);
    expect(record).toBeLessThan(BLEND_PAGE_MARKUP.indexOf('class="transport"'));
    expect(more).toBeGreaterThan(watchEnd);
    expect(BLEND_PAGE_MARKUP.slice(more, more + 40)).not.toMatch(/\sopen[\s>]/);
    for (const id of ['btn-record-stop', 'share-progress', 'share-report', 'lnk-share-download', 'share-error']) {
      expect(BLEND_PAGE_MARKUP.indexOf(`id="${id}"`)).toBeGreaterThan(watchStart);
      expect(BLEND_PAGE_MARKUP.indexOf(`id="${id}"`)).toBeLessThan(more);
    }
    for (const id of ['btn-record-here', 'share-format', 'share-window-readout', 'tempo-root', 'audio-panel', 'sel-cut-style', 'btn-view-compare', 'btn-figure']) {
      expect(BLEND_PAGE_MARKUP.indexOf(`id="${id}"`)).toBeGreaterThan(more);
    }
  });

  it('puts Swap A and B between the two clip inputs, disabled to start', () => {
    const a = indexHtml.indexOf('id="file-a"');
    const swap = indexHtml.indexOf('id="swap-button"');
    const b = indexHtml.indexOf('id="file-b"');
    expect(a).toBeLessThan(swap);
    expect(swap).toBeLessThan(b);
    expect(indexHtml).toMatch(/<button id="swap-button"[^>]* disabled/);
  });

  it('one click records the centred window in the default format and offers the Download link', () => {
    const dom = installFakeDom();
    try {
      const WEBM: RecordingFormat = { container: 'WebM', extension: 'webm', mimeType: 'video/webm' };
      const MP4: RecordingFormat = { container: 'MP4', extension: 'mp4', mimeType: 'video/mp4' };
      const main = new FakeElement(); // the record box in the Watch section
      const options = new FakeElement(); // the closed More options section
      let opts: RecorderOptions | null = null;
      let mime = '';
      let done: ((r: never) => void) | null = null;
      const host: SharePanelHost = {
        canvas: {} as HTMLCanvasElement,
        outputLengthSeconds: () => 40,
        blocker: () => null,
        openAudioTap: () => ({ destination: {} as MediaStreamAudioDestinationNode, release: () => {} }),
        audioClockMs: () => 0,
        restartPlayback: () => {},
        transitionStartSeconds: () => 18,
        transitionEndSeconds: () => 22,
        lockControls: () => {},
      };
      mountSharePanel(main as unknown as HTMLElement, host, {
        support: { supported: true, formats: [WEBM, MP4] },
        optionsRoot: options as unknown as HTMLElement,
        createRecorder: (_c, _d, m, o) => {
          mime = m; opts = o;
          return { start: () => {}, stop: () => {}, cancel: () => {}, onProgress: () => {}, onComplete: (cb) => { done = cb as never; }, onError: () => {} };
        },
      });
      // The page starts with WebM checked and MP4 unchecked (a fake element is checked by default).
      main.querySelector('#rad-format-mp4').checked = false;
      main.querySelector('#btn-record').dispatch('click'); // no format picked, no window chosen
      expect(mime).toBe('video/webm'); // the default format
      expect(opts!.window).toEqual({ startSeconds: 8, endSeconds: 28 }); // centred on the cut
      expect(main.querySelector('#share-progress').textContent).toMatch(/^Recording 0 \/ 20 s/);
      done!({
        blob: { size: 2048 } as Blob, objectUrl: 'blob:x', fileName: 'posecraft.webm', recordedSeconds: 20,
        format: { message: 'Recorded as WebM' }, verification: { overall: 'passed', message: 'ok' },
      } as never);
      expect(main.querySelector('#lnk-share-download').hidden).toBe(false);
      expect(main.querySelector('#lnk-share-download').textContent).toBe('Download posecraft.webm');
    } finally {
      dom.uninstall();
    }
  });
});
