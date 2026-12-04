// Preservation tests for the iOS Safari upload fix (spec: .kiro/specs/ios-safari-upload, task 2).
// Property 2: desktop flows (videos that load and seek promptly with a decoded frame and a finite
// duration) behave exactly as before. These tests capture today's behaviour, so they PASS on the
// unfixed code and must still pass after the fix. Fakes only: no browser, no network.
//
// Not duplicated here: GPU to CPU fallback (test/delegate.test.ts), no network (test/noNetwork.test.ts),
// repository content (test/repositoryContent.test.ts), trim rules (test/trimWindow.test.ts).
import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { installFakeDom } from './fakeDom';
import { installNoNetwork, type NoNetworkHandle } from './noNetwork';
import { loadVideo } from '../src/extract/loadVideo';
import { Pose_Extractor, SAMPLE_RATE, type ExtractionProgress } from '../src/extract/poseExtractor';

/** How a prompt desktop browser delivers `seeked`: inside the setter, next microtask, or next macrotask. */
type EventOrder = 'sync' | 'microtask' | 'macrotask';

/** Desktop-like video: a decoded frame is always present (readyState 4), seeks settle promptly. */
function desktopVideo(duration: number, order: EventOrder) {
  const target = new EventTarget();
  const seeks: number[] = [];
  const v = Object.assign(target, { readyState: 4, duration, pause: () => {} });
  Object.defineProperty(v, 'currentTime', {
    get: () => seeks[seeks.length - 1] ?? 0,
    set(t: number) {
      seeks.push(t);
      const fire = () => target.dispatchEvent(new Event('seeked'));
      if (order === 'sync') fire();
      else if (order === 'microtask') queueMicrotask(fire);
      else setTimeout(fire, 0);
    },
  });
  return { video: v as unknown as HTMLVideoElement, seeks };
}

function recordingLandmarker() {
  const timestamps: number[] = [];
  const landmarker = {
    detectForVideo: (_v: unknown, ts: number) => { timestamps.push(ts); return { worldLandmarks: [], landmarks: [] }; },
    close: () => {},
  } as unknown as PoseLandmarker;
  return { landmarker, timestamps };
}

const g = globalThis as unknown as Record<string, unknown>;
const savedGlobals = new Map<string, PropertyDescriptor | undefined>();
function define(name: string, value: unknown): void {
  if (!savedGlobals.has(name)) savedGlobals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
afterEach(() => {
  for (const [n, d] of savedGlobals) { if (d) Object.defineProperty(globalThis, n, d); else delete g[n]; }
  savedGlobals.clear();
});

describe('Property 2 (preservation): extraction on a prompt desktop video', { timeout: 60_000 }, () => {
  it('yields floor(duration * SAMPLE_RATE) frames with timestamps round(i / SAMPLE_RATE * 1000)', async () => {
    define('HTMLMediaElement', { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 1, max: 24 }), // sample count
      fc.double({ min: 0, max: 0.03, noNaN: true }), // fractional second beyond the whole ticks
      fc.constantFrom<EventOrder>('sync', 'microtask', 'macrotask'),
      async (samples, extra, order) => {
        const duration = (samples + extra * SAMPLE_RATE * 0.9) / SAMPLE_RATE;
        const total = Math.max(0, Math.floor(duration * SAMPLE_RATE));
        const { video, seeks } = desktopVideo(duration, order);
        const { landmarker, timestamps } = recordingLandmarker();
        const progress: ExtractionProgress[] = [];
        const raw = await new Pose_Extractor(landmarker).extract(video, (p) => progress.push({ ...p }));

        expect(raw.frames).toHaveLength(total);
        expect(raw.startSeconds).toBe(0);
        expect(seeks).toEqual(Array.from({ length: total }, (_, i) => i / SAMPLE_RATE));
        expect(timestamps).toEqual(Array.from({ length: total }, (_, i) => Math.round((i / SAMPLE_RATE) * 1000)));
        expect(progress).toEqual([{ processed: 0, total }, ...Array.from({ length: total }, (_, i) => ({ processed: i + 1, total }))]);
      },
    ), { numRuns: 15 });
  });

  it('with a range seeks start + i / SAMPLE_RATE and keeps timestamps from i / SAMPLE_RATE', async () => {
    define('HTMLMediaElement', { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 });
    await fc.assert(fc.asyncProperty(
      fc.integer({ min: 0, max: 20 }), // start, whole seconds
      fc.integer({ min: 1, max: 24 }), // sample count in the window
      fc.constantFrom<EventOrder>('sync', 'microtask', 'macrotask'),
      async (start, samples, order) => {
        const end = start + samples / SAMPLE_RATE + 0.001;
        const { video, seeks } = desktopVideo(end + 5, order);
        const { landmarker, timestamps } = recordingLandmarker();
        const raw = await new Pose_Extractor(landmarker).extract(video, () => {}, { startSeconds: start, endSeconds: end });
        const total = Math.floor((end - start) * SAMPLE_RATE);
        expect(raw.frames).toHaveLength(total);
        expect(raw.startSeconds).toBe(start);
        expect(seeks).toEqual(Array.from({ length: total }, (_, i) => start + i / SAMPLE_RATE));
        expect(timestamps).toEqual(Array.from({ length: total }, (_, i) => Math.round((i / SAMPLE_RATE) * 1000)));
      },
    ), { numRuns: 15 });
  });

  it('keeps the existing "Video seek failed" text for an error event during a seek', async () => {
    define('HTMLMediaElement', { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 });
    const target = new EventTarget();
    const v = Object.assign(target, { readyState: 4, duration: 2, pause: () => {} });
    Object.defineProperty(v, 'currentTime', { set() { queueMicrotask(() => target.dispatchEvent(new Event('error'))); } });
    const { landmarker } = recordingLandmarker();
    await expect(new Pose_Extractor(landmarker).extract(v as unknown as HTMLVideoElement, () => {})).rejects.toThrow('Video seek failed');
  });
});

/** Fake document for loadVideo: createElement('video') returns a video that reacts to `src`. */
function installLoadEnv(onSrc: (v: LoadFakeVideo) => void): LoadFakeVideo {
  const video = new LoadFakeVideo(onSrc);
  define('document', {
    createElement: () => video,
    body: { appendChild: (c: unknown) => c, removeChild: (c: unknown) => c },
  });
  return video;
}
class LoadFakeVideo extends EventTarget {
  muted = false;
  playsInline = false;
  preload = '';
  duration = 10;
  readyState = 0;
  style: Record<string, string> = {};
  private _src = '';
  constructor(private readonly onSrc: (v: LoadFakeVideo) => void) { super(); }
  get src(): string { return this._src; }
  set src(v: string) { this._src = v; this.onSrc(this); }
  setAttribute(): void {}
  removeAttribute(): void {}
  load(): void {}
  play(): Promise<void> { return Promise.resolve(); }
  pause(): void {}
  remove(): void {}
}

describe('Property 2 (preservation): loadVideo on a prompt desktop browser', () => {
  it('resolves with the same element once loadedmetadata fires, for any prompt event order', async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom<EventOrder>('sync', 'microtask', 'macrotask'), async (order) => {
      const video = installLoadEnv((v) => {
        const fire = () => { v.readyState = 1; v.dispatchEvent(new Event('loadedmetadata')); };
        if (order === 'sync') queueMicrotask(fire); // the listener is attached before src is set; keep the event after it
        else if (order === 'microtask') queueMicrotask(fire);
        else setTimeout(fire, 0);
      });
      const got = await loadVideo('blob:ok');
      expect(got).toBe(video as unknown);
      expect((got as unknown as LoadFakeVideo).src).toBe('blob:ok');
    }), { numRuns: 12 });
  });

  it('rejects with Error("decode") when the element fires error', async () => {
    installLoadEnv((v) => queueMicrotask(() => v.dispatchEvent(new Event('error'))));
    await expect(loadVideo('blob:bad')).rejects.toThrow(/^decode$/);
  });
});

describe('Property 2 (preservation): handleFile messages and stale handling', () => {
  let net: NoNetworkHandle | null = null;
  afterEach(() => {
    net?.restore(); net = null;
    vi.doUnmock('../src/extract/loadVideo');
    vi.doUnmock('../src/extract/modelCheck');
    vi.doUnmock('../src/extract/poseExtractor');
    vi.resetModules();
  });

  /** Imports main.ts with a scripted loadVideo. Returns the dom and the extraction spy. */
  async function boot(loads: (() => Promise<unknown>)[]) {
    const dom = installFakeDom();
    net = installNoNetwork({ respond: () => new Response('', { status: 404 }) });
    const origUrl = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    (globalThis as unknown as { URL: unknown }).URL = Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    const extract = vi.fn(async () => { throw new Error('extraction must not run in this scenario'); });
    let n = 0;
    vi.resetModules();
    vi.doMock('../src/extract/loadVideo', () => ({ loadVideo: () => loads[n++](), releaseVideo: () => {} }));
    vi.doMock('../src/extract/modelCheck', async (orig) => ({ ...(await orig<object>()), checkModel: async () => null }));
    vi.doMock('../src/extract/poseExtractor', async (orig) => ({ ...(await orig<object>()), extractWithFallback: extract }));
    await import('../src/main');
    const pick = (slot: 'a' | 'b', name: string) => {
      const input = dom.byId(`file-${slot}`);
      input.files = [new File([new Uint8Array([1])], name, { type: 'video/mp4' })];
      input.dispatch('change');
    };
    const done = () => { if (origUrl) Object.defineProperty(globalThis, 'URL', origUrl); dom.uninstall(); };
    return { dom, pick, extract, done };
  }
  const settle = () => new Promise((r) => setTimeout(r, 50));

  it('rejects a short video with the existing minimum-length message and does not extract', async () => {
    const { dom, pick, extract, done } = await boot([async () => ({ duration: 1, videoWidth: 640, videoHeight: 480 })]);
    try {
      pick('a', 'short.mp4');
      await settle();
      expect(dom.byId('error-a').textContent).toBe('Clip A: short.mp4 is 1.0 s long. The minimum is 3 s.');
      expect(extract).not.toHaveBeenCalled();
    } finally { done(); }
  });

  it('shows the existing unreadable-video message when the load fails with a decode error', async () => {
    const { dom, pick, extract, done } = await boot([async () => { throw new Error('decode'); }]);
    try {
      pick('b', 'notes.mp4');
      await settle();
      expect(dom.byId('error-b').textContent).toBe('Clip B: "notes.mp4" is not a video this browser can read. Choose an MP4 or WebM dance video.');
      expect(extract).not.toHaveBeenCalled();
    } finally { done(); }
  });

  it('ignores the result of a superseded pick', async () => {
    let late!: (v: unknown) => void;
    const first = new Promise((r) => { late = r; });
    const { dom, pick, extract, done } = await boot([() => first, async () => { throw new Error('decode'); }]);
    try {
      pick('a', 'first.mp4');
      pick('a', 'second.mp4');
      await settle();
      const shown = dom.byId('error-a').textContent;
      expect(shown).toContain('second.mp4');
      late({ duration: 10, videoWidth: 640, videoHeight: 480 }); // the first load now completes, too late
      await settle();
      expect(dom.byId('error-a').textContent).toBe(shown);
      expect(dom.byId('status-a').textContent).not.toMatch(/starting|reading the dancer/);
      expect(extract).not.toHaveBeenCalled();
    } finally { done(); }
  });
});
