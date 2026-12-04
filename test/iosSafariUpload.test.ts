// Bug condition exploration for the iOS Safari upload hang (spec: .kiro/specs/ios-safari-upload, task 1).
// Property 1: a picked clip always yields progress or a visible message, within a bounded time.
//
// These tests encode the EXPECTED behaviour, so they FAIL on the unfixed code and pass after the fix.
// They use fake video and document objects and Vitest fake timers only: no browser, no network.
// A pending promise is detected by advancing fake time and checking a `settled` flag, so an unfixed
// hang fails by assertion and never blocks the test runner.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { installFakeDom } from './fakeDom';
import { installNoNetwork, type NoNetworkHandle } from './noNetwork';
import { loadVideo } from '../src/extract/loadVideo';
import { Pose_Extractor } from '../src/extract/poseExtractor';

/** Longer than any sane budget in the design (load 15 s, seek 8 s per seek). */
const FAR_PAST_BUDGET_MS = 60_000;

type Outcome = { settled: boolean; value?: unknown; error?: unknown };

/** Watches a promise without awaiting it, so an unsettled promise cannot hang the test. */
function track(p: Promise<unknown>): Outcome {
  const out: Outcome = { settled: false };
  p.then(
    (value) => { out.settled = true; out.value = value; },
    (error) => { out.settled = true; out.error = error; },
  );
  return out;
}

interface FakeVideoOptions {
  readyState?: number;
  duration?: number;
  /** What happens after `currentTime` is set. 'never' means `seeked` never fires. */
  seek?: 'never' | 'seeked-without-frame';
  /** Fake ms until a frame is decoded after a seek (only for 'seeked-without-frame'). */
  frameDelayMs?: number;
  withFrameCallback?: boolean;
}

/** Event-target stand-in for HTMLVideoElement. Fires nothing unless told to. */
class FakeVideo extends EventTarget {
  readyState: number;
  duration: number;
  muted = false;
  playsInline = false;
  preload = '';
  src = '';
  videoWidth = 640;
  videoHeight = 480;
  style: Record<string, string> = {};
  attributes: Record<string, string> = {};
  /** True once a frame for the current position is decoded. */
  decoded = true;
  loadCalls = 0;
  removed = false;
  private time = 0;
  private frameCallbacks: (() => void)[] = [];
  requestVideoFrameCallback?: (cb: () => void) => number;

  constructor(private readonly opts: FakeVideoOptions = {}) {
    super();
    this.readyState = opts.readyState ?? 4;
    this.duration = opts.duration ?? 1;
    if (opts.withFrameCallback) {
      this.requestVideoFrameCallback = (cb) => { this.frameCallbacks.push(cb); return this.frameCallbacks.length; };
    }
  }
  get currentTime(): number { return this.time; }
  set currentTime(t: number) {
    this.time = t;
    if (this.opts.seek !== 'seeked-without-frame') return; // 'never' (or unset): `seeked` never fires
    this.readyState = 1;
    this.decoded = false;
    setTimeout(() => this.dispatchEvent(new Event('seeked')), 0);
    setTimeout(() => {
      this.decoded = true;
      this.readyState = 4;
      const cbs = this.frameCallbacks.splice(0);
      for (const cb of cbs) cb();
    }, this.opts.frameDelayMs ?? 200);
  }
  setAttribute(name: string, value: string): void { this.attributes[name] = value; }
  removeAttribute(name: string): void { delete this.attributes[name]; }
  load(): void { this.loadCalls++; }
  play(): Promise<void> { return Promise.resolve(); }
  pause(): void {}
  remove(): void { this.removed = true; }
}

function fakeLandmarker(video: FakeVideo): { landmarker: PoseLandmarker; calls: { readyState: number; decoded: boolean }[] } {
  const calls: { readyState: number; decoded: boolean }[] = [];
  const landmarker = {
    detectForVideo: () => {
      calls.push({ readyState: video.readyState, decoded: video.decoded });
      return { worldLandmarks: [], landmarks: [] };
    },
    close: () => {},
  } as unknown as PoseLandmarker;
  return { landmarker, calls };
}

const g = globalThis as unknown as Record<string, unknown>;
const saved = new Map<string, PropertyDescriptor | undefined>();
function define(name: string, value: unknown): void {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
function restoreGlobals(): void {
  for (const [n, d] of saved) { if (d) Object.defineProperty(globalThis, n, d); else delete g[n]; }
  saved.clear();
}

/** Installs a fake document whose createElement('video') returns `video`, plus the media constants. */
function installFakeVideoEnv(video: FakeVideo): void {
  define('document', {
    createElement: () => video,
    body: { appendChild: (c: unknown) => c, removeChild: (c: unknown) => c },
  });
  define('HTMLMediaElement', { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2, HAVE_FUTURE_DATA: 3, HAVE_ENOUGH_DATA: 4 });
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); restoreGlobals(); });

describe('Property 1 (bug condition): loadVideo never leaves the caller waiting forever', () => {
  it('rejects with a timeout when neither loadedmetadata nor error fires', async () => {
    const video = new FakeVideo({ readyState: 0 });
    installFakeVideoEnv(video);
    const out = track(loadVideo('blob:never-loads'));
    await vi.advanceTimersByTimeAsync(FAR_PAST_BUDGET_MS);
    // Unfixed: out.settled is false (promise still pending after 60 s of fake time).
    expect(out.settled, 'loadVideo still pending after 60 s of fake time').toBe(true);
    expect((out.error as { kind?: string } | undefined)?.kind).toBe('timeout');
  });

  it('prepares the element for iOS Safari: attributes, load() and a hidden node', async () => {
    const video = new FakeVideo({ readyState: 0 });
    installFakeVideoEnv(video);
    const attached: unknown[] = [];
    (document as unknown as { body: { appendChild: (c: unknown) => unknown } }).body.appendChild = (c) => { attached.push(c); return c; };
    track(loadVideo('blob:never-loads'));
    await vi.advanceTimersByTimeAsync(FAR_PAST_BUDGET_MS);
    expect(video.attributes.muted).toBeDefined();
    expect(video.attributes.playsinline).toBeDefined();
    expect(video.loadCalls, 'load() was never called').toBeGreaterThan(0);
    expect(attached, 'video element was never attached to the DOM').toContain(video);
  });
});

describe('Property 1 (bug condition): extraction never hangs on a seek or reads an undecoded frame', () => {
  it('rejects with a seek timeout that names the time when seeked never fires', async () => {
    const video = new FakeVideo({ seek: 'never', duration: 1 });
    installFakeVideoEnv(video);
    const { landmarker } = fakeLandmarker(video);
    const out = track(new Pose_Extractor(landmarker).extract(video as unknown as HTMLVideoElement, () => {}));
    await vi.advanceTimersByTimeAsync(FAR_PAST_BUDGET_MS);
    // Unfixed: out.settled is false (the first seek never settles).
    expect(out.settled, 'extract still pending after 60 s of fake time').toBe(true);
    expect((out.error as Error | undefined)?.message).toMatch(/seek timed out at 0(\.0+)? s/i);
  });

  it('does not call detectForVideo before a frame is decoded (seeked with readyState 1)', async () => {
    const video = new FakeVideo({ seek: 'seeked-without-frame', duration: 1 });
    installFakeVideoEnv(video);
    const { landmarker, calls } = fakeLandmarker(video);
    // One tick only: a range of 1/30 s gives floor(0.034 * 30) = 1 sample.
    track(new Pose_Extractor(landmarker).extract(video as unknown as HTMLVideoElement, () => {}, { startSeconds: 0, endSeconds: 0.034 }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.length, 'detectForVideo was never called').toBeGreaterThan(0);
    // Unfixed: the first call has readyState 1 and decoded false.
    for (const c of calls) expect(c.readyState, `detectForVideo called with readyState ${c.readyState}`).toBeGreaterThanOrEqual(2);
  });

  it('waits for the frame callback when requestVideoFrameCallback exists', async () => {
    const video = new FakeVideo({ seek: 'seeked-without-frame', duration: 1, withFrameCallback: true });
    installFakeVideoEnv(video);
    const { landmarker, calls } = fakeLandmarker(video);
    track(new Pose_Extractor(landmarker).extract(video as unknown as HTMLVideoElement, () => {}, { startSeconds: 0, endSeconds: 0.034 }));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls.length, 'detectForVideo was never called').toBeGreaterThan(0);
    for (const c of calls) expect(c.decoded, 'detectForVideo called before a frame was decoded').toBe(true);
  });

  it.each([['NaN', Number.NaN], ['Infinity', Number.POSITIVE_INFINITY], ['zero', 0], ['negative', -1]])(
    'rejects with a plain error and does not extract when duration is %s',
    async (_label, duration) => {
      // Seeks never settle here so that an unfixed Infinity cannot spin a loop under fake timers.
      const video = new FakeVideo({ seek: 'never', duration });
      installFakeVideoEnv(video);
      const { landmarker, calls } = fakeLandmarker(video);
      const out = track(new Pose_Extractor(landmarker).extract(video as unknown as HTMLVideoElement, () => {}));
      await vi.advanceTimersByTimeAsync(FAR_PAST_BUDGET_MS);
      // Unfixed NaN/zero/negative: resolves with no frames and no message. Infinity: pending forever.
      expect(out.settled, 'extract still pending').toBe(true);
      expect(out.error, 'extract resolved without an error for a bad duration').toBeInstanceOf(Error);
      expect((out.error as Error).message).not.toMatch(/seek timed out/i);
      expect(calls.length).toBe(0);
    },
  );
});

describe('Property 1 (bug condition): handleFile shows a status before the video load', () => {
  let net: NoNetworkHandle | null = null;
  afterEach(() => { net?.restore(); net = null; vi.doUnmock('../src/extract/loadVideo'); vi.resetModules(); });

  it('reads "opening the video..." right after a pick while the load is pending', async () => {
    vi.useRealTimers(); // the module import needs real microtasks and timers
    const dom = installFakeDom();
    net = installNoNetwork({ respond: () => new Response('', { status: 404 }) });
    const origUrl = Object.getOwnPropertyDescriptor(globalThis, 'URL');
    (globalThis as unknown as { URL: unknown }).URL = Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} });
    try {
      vi.resetModules();
      vi.doMock('../src/extract/loadVideo', () => ({
        loadVideo: () => new Promise(() => {}), // stays pending, like iOS Safari
        releaseVideo: () => {},
      }));
      await import('../src/main');
      dom.byId('error-a').textContent = 'Clip A: an earlier error';
      const input = dom.byId('file-a');
      input.files = [new File([new Uint8Array([1])], 'dance.mov', { type: 'video/quicktime' })];
      input.dispatch('change');
      await new Promise((r) => setTimeout(r, 50));
      // Unfixed: status-a is '' because setStatus runs only after loadVideo resolves.
      expect(dom.byId('status-a').textContent).toMatch(/opening the video/i);
      expect(dom.byId('error-a').textContent, 'earlier error not cleared').toBe('');
    } finally {
      if (origUrl) Object.defineProperty(globalThis, 'URL', origUrl);
      dom.uninstall();
    }
  });
});
