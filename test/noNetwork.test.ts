// Existing_Network_Test baseline (Requirements 2.1, 2.3, 2.4). Later stages add scenarios here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installNoNetwork, classifyBody, type NoNetworkHandle } from './noNetwork';
import { installFakeDom, FakeElement } from './fakeDom';
import { checkModel, MODEL_PATH } from '../src/extract/modelCheck';
import { serializeSampleClip } from '../src/extract/sampleClip';
import type { RawClip } from '../src/extract/poseExtractor';
import { decodeClipAudio, detectSeparateAudioFile } from '../src/audio/audioBeat';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

const audioPackages = import.meta.glob('../node_modules/@audio/**/*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sources = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

let net: NoNetworkHandle | null = null;
afterEach(() => { net?.restore(); net = null; });

describe('harness: classifyBody', () => {
  it('flags Blob, File, ArrayBuffer, typed arrays and DataView', () => {
    expect(classifyBody(new Blob(['x']))).toEqual(['Blob']);
    expect(classifyBody(new File(['x'], 'v.mp4'))).toEqual(['Blob']);
    expect(classifyBody(new ArrayBuffer(4))).toEqual(['ArrayBuffer']);
    expect(classifyBody(new Float32Array(4))).toEqual(['typed-array']);
    expect(classifyBody(new Uint8Array(4))).toEqual(['typed-array']);
    expect(classifyBody(new DataView(new ArrayBuffer(4)))).toEqual(['typed-array']);
  });

  it('flags landmark JSON, including real sample clip text, and FormData holding a Blob', () => {
    expect(classifyBody(sampleA)).toEqual(['landmark-json']);
    expect(classifyBody(JSON.stringify({ landmarks: [[{ x: 0, y: 0, z: 0 }]] }))).toEqual(['landmark-json']);
    const fd = new FormData();
    fd.append('f', new Blob(['x']));
    expect(classifyBody(fd)).toEqual(['Blob']);
  });

  it('does not flag empty or harmless bodies', () => {
    expect(classifyBody(null)).toEqual([]);
    expect(classifyBody(undefined)).toEqual([]);
    expect(classifyBody('hello')).toEqual([]);
    expect(classifyBody(JSON.stringify({ ok: true }))).toEqual([]);
  });
});

describe('harness: spies', () => {
  it('records and flags calls through fetch, XMLHttpRequest, WebSocket and sendBeacon', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    await fetch('/a', { method: 'POST', body: new Uint8Array(2) });
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/b');
    xhr.send(new Blob(['x']));
    const ws = new WebSocket('wss://example.invalid/c');
    ws.send(new ArrayBuffer(1));
    navigator.sendBeacon('/d', sampleB);
    expect(net.calls.map((c) => c.api)).toEqual(['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocket', 'sendBeacon']);
    expect(net.flagged().map((c) => c.flags[0])).toEqual(['typed-array', 'Blob', 'ArrayBuffer', 'landmark-json']);
    expect(() => net!.assertNoMediaData()).toThrow(/carried media or landmark data/);
  });

  it('rejects fetch when no responder is given, so nothing reaches a real network', async () => {
    net = installNoNetwork();
    await expect(fetch('/x')).rejects.toThrow(/blocked/);
    expect(net.calls).toHaveLength(1);
  });

  it('restores the globals', () => {
    const before = globalThis.fetch;
    installNoNetwork().restore();
    expect(globalThis.fetch).toBe(before);
  });
});

describe('baseline: existing page flows', () => {
  it('model check sends one same-origin HEAD request with no body', async () => {
    net = installNoNetwork({ respond: () => new Response('', { status: 200, headers: { 'content-type': 'application/octet-stream' } }) });
    expect(await checkModel()).toBeNull();
    expect(net.calls).toHaveLength(1);
    expect(net.calls[0]).toMatchObject({ api: 'fetch', url: MODEL_PATH, method: 'HEAD', body: null });
    expect(net.calls[0].url).not.toMatch(/^[a-z]+:\/\//i);
    net.assertNoMediaData();
  });

  it('exported sample clip text is recognised as landmark data (detector sanity check)', () => {
    const joints = Object.fromEntries(Object.keys(JSON.parse(sampleA).frames.find((f: unknown) => f).joints).map((k) => [k, { x: 0, y: 0, z: 0 }]));
    const raw = { frames: [{ joints, hipScreen: { x: 0, y: 0 } }] } as unknown as RawClip;
    expect(classifyBody(serializeSampleClip(raw, { videoWidth: 1, videoHeight: 1 }))).toEqual(['landmark-json']);
  });

  describe('sample button flow (main.ts with a fake DOM)', () => {
    let dom: ReturnType<typeof installFakeDom>;
    beforeEach(() => { dom = installFakeDom(); });
    afterEach(() => { dom.uninstall(); });

    it('fetches only the two same-origin sample JSON files and sends no media or landmark data', async () => {
      const files: Record<string, string> = { '/samples/a.json': sampleA, '/samples/b.json': sampleB };
      net = installNoNetwork({
        respond: (url) => (url in files ? new Response(files[url], { status: 200 }) : new Response('', { status: 404 })),
      });
      const main = await import('../src/main');
      dom.byId('sample-button').dispatch('click');
      for (let i = 0; i < 200 && !main.state.blendingEnabled; i++) await new Promise((r) => setTimeout(r, 10));

      expect(main.state.blendingEnabled).toBe(true);
      expect(main.state.clipA?.frames.length).toBeGreaterThan(0);
      expect(main.state.clipB?.frames.length).toBeGreaterThan(0);
      expect(net.calls.map((c) => `${c.api} ${c.method} ${c.url}`).sort()).toEqual([
        'fetch GET /samples/a.json',
        'fetch GET /samples/b.json',
      ]);
      expect(net.calls.every((c) => c.body === null)).toBe(true);
      net.assertNoMediaData();
    });
  });
});

describe('M1: tempo flow on the sample pair (Requirements 2.1, 2.3, 2.4)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  beforeEach(() => { dom = installFakeDom(); });
  afterEach(() => { dom.uninstall(); });

  const wait = async (until: () => boolean): Promise<void> => {
    for (let i = 0; i < 500 && !until(); i++) await new Promise((r) => setTimeout(r, 10));
  };

  it('runs the estimator and every tempo panel action with only the two sample fetches and no media data', async () => {
    const files: Record<string, string> = { '/samples/a.json': sampleA, '/samples/b.json': sampleB };
    net = installNoNetwork({
      respond: (url) => (url in files ? new Response(files[url], { status: 200 }) : new Response('', { status: 404 })),
    });
    vi.resetModules(); // a fresh page, so its panel elements register in this test's fake DOM
    const main = await import('../src/main');
    dom.byId('sample-button').dispatch('click');
    await wait(() => main.state.blendingEnabled);
    expect(main.state.blendingEnabled).toBe(true);

    // Tempo estimation runs in the background; wait until both Clips show an estimate.
    await wait(() => /estimate/.test(dom.byId('tempo-a-bpm').textContent) && /estimate/.test(dom.byId('tempo-b-bpm').textContent));
    expect(dom.byId('tempo-a-bpm').textContent).toMatch(/estimate/);
    expect(dom.byId('tempo-b-bpm').textContent).toMatch(/estimate/);

    const click = (id: string): void => dom.byId(id).dispatch('click');
    const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 150)); // beat-aware cut is debounced 100 ms

    // Clip-level tap (two taps), BPM field, x2 and /2.
    click('tempo-a-tap');
    click('tempo-a-tap');
    dom.byId('tempo-a-field').value = '120';
    click('tempo-a-set');
    click('tempo-a-x2');
    click('tempo-a-half');
    // Beat offset slider and its reset.
    dom.byId('tempo-b-offset').value = '40';
    dom.byId('tempo-b-offset').dispatch('input');
    click('tempo-b-offset-reset');
    // Pair override: tap, field, x2, /2, bar-boundary cut, reset.
    click('tempo-pair-tap');
    click('tempo-pair-tap');
    dom.byId('tempo-pair-field').value = '100';
    click('tempo-pair-set');
    click('tempo-pair-x2');
    click('tempo-pair-half');
    click('tempo-bar-cut');
    click('tempo-pair-reset');
    await settle();

    expect(dom.byId('tempo-working-bpm').textContent).not.toBe('');
    expect(net.calls.map((c) => `${c.api} ${c.method} ${c.url}`).sort()).toEqual([
      'fetch GET /samples/a.json',
      'fetch GET /samples/b.json',
    ]);
    expect(net.calls.every((c) => c.body === null)).toBe(true);
    net.assertNoMediaData();
  }, 30000);
});

describe('M1: audio paths (Requirements 2.1, 2.2, 2.3, 2.4)', () => {
  const decoded = { samples: new Float32Array(44100 * 4), sampleRate: 44100, durationSeconds: 4 };
  const result = { bpm: 120, beatTimes: [0.5, 1, 1.5, 2], confidence: 0.9 };

  it('decodeClipAudio decodes and detects locally with no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const seen: Float32Array[] = [];
    const out = await decodeClipAudio(new File([new Uint8Array(64)], 'clip.mp4', { type: 'video/mp4' }), 'Clip A', {
      decoder: async () => decoded,
      detector: { detect: async (s) => { seen.push(s); return result; } },
    });
    expect(out.status).toBe('estimate');
    expect(seen).toHaveLength(1); // the detector got the samples in-process
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });

  it('decodeClipAudio failure path (separate file offered) makes no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const out = await decodeClipAudio(new File([new Uint8Array(8)], 'clip.mp4'), 'Clip B', {
      decoder: async () => { throw new Error('cannot decode'); },
      detector: { detect: async () => result },
    });
    expect(out).toMatchObject({ status: 'failed', kind: 'decode-failed', offerSeparateFile: true });
    expect(net.calls).toEqual([]);
  });

  it('detectSeparateAudioFile (valid, unsupported, undecodable) makes no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const detector = { detect: async () => result };
    const ok = await detectSeparateAudioFile(new File([new Uint8Array(64)], 'song.wav', { type: 'audio/wav' }), 'Clip A', {
      decoder: async () => decoded,
      detector,
    });
    const unsupported = await detectSeparateAudioFile(new File([new Uint8Array(8)], 'notes.txt', { type: 'text/plain' }), 'Clip A', { detector });
    const bad = await detectSeparateAudioFile(new File([new Uint8Array(8)], 'song.mp3', { type: 'audio/mpeg' }), 'Clip A', {
      decoder: async () => { throw new Error('bad data'); },
      detector,
    });
    expect(ok.status).toBe('estimate');
    expect(unsupported).toMatchObject({ status: 'failed', kind: 'unsupported-format' });
    expect(bad).toMatchObject({ status: 'failed', kind: 'decode-failed' });
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });
});

describe('M1: source scan of src/audio, src/tempo and @audio/beat', () => {
  const entries = Object.entries(sources).map(([p, text]) => [p.replace('../', ''), text] as const);
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const NETWORK = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts/;

  it('src/audio and src/tempo exist and are scanned', () => {
    expect(entries.filter(([p]) => p.startsWith('src/audio/')).length).toBeGreaterThan(0);
    expect(entries.filter(([p]) => p.startsWith('src/tempo/')).length).toBeGreaterThan(0);
  });

  it('src/audio and src/tempo use no network API', () => {
    const offenders = entries.filter(([p, t]) => /^src\/(audio|tempo)\//.test(p) && NETWORK.test(stripComments(t))).map(([p]) => p);
    expect(offenders).toEqual([]);
  });

  it('the @audio/* packages in node_modules (the beat detection code that gets bundled) use no network API', () => {
    const offenders = Object.entries(audioPackages).filter(([, text]) => NETWORK.test(stripComments(text))).map(([p]) => p);
    const scanned = Object.keys(audioPackages).length;
    expect(scanned).toBeGreaterThan(5);
    expect(offenders).toEqual([]);
  });
});

describe('source scan: no network API outside the known same-origin callers', () => {
  const entries = Object.entries(sources).map(([p, text]) => [p.replace('../', ''), text] as const);
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  it('finds source files', () => {
    expect(entries.length).toBeGreaterThan(10);
  });

  it('src/tempo, src/audio and src/share contain no fetch(, XMLHttpRequest, WebSocket or sendBeacon', () => {
    const offenders: string[] = [];
    for (const [path, text] of entries) {
      if (!/^src\/(tempo|audio|share)\//.test(path)) continue;
      if (/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(stripComments(text))) offenders.push(path);
    }
    expect(offenders).toEqual([]);
  });

  it('the whole of src uses fetch only in main.ts and extract/modelCheck.ts, and no other network API', () => {
    const fetchUsers: string[] = [];
    const others: string[] = [];
    for (const [path, text] of entries) {
      const code = stripComments(text);
      if (/\bfetch\s*\(/.test(code)) fetchUsers.push(path);
      if (/XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(code)) others.push(path);
    }
    expect(fetchUsers.sort()).toEqual(['src/extract/modelCheck.ts', 'src/main.ts']);
    expect(others).toEqual([]);
  });

  it('the two existing fetch calls send no body', () => {
    for (const path of ['src/main.ts', 'src/extract/modelCheck.ts']) {
      const code = stripComments(entries.find(([p]) => p === path)![1]);
      expect(code).not.toMatch(/\bbody\s*:/);
    }
  });
});

// ---- M3 (task 4.14): audio panel, generated beat, crossfade (Requirements 2.1, 2.3, 2.4) ----
// The browser-side check of the generated beat (test/generatedBeatTiming.test.ts) already asserts
// that no request leaves 127.0.0.1 while the beat renders, so it is not repeated here.
describe('M3: audio panel flow on the sample pair (Requirements 2.1, 2.3, 2.4)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  beforeEach(() => { dom = installFakeDom(); });
  afterEach(() => { dom.uninstall(); });
  const wait = async (until: () => boolean): Promise<void> => {
    for (let i = 0; i < 500 && !until(); i++) await new Promise((r) => setTimeout(r, 10));
  };
  it('source select, volume, mute, accent toggle, Play and Pause make only the two sample fetches and no media data', async () => {
    const files: Record<string, string> = { '/samples/a.json': sampleA, '/samples/b.json': sampleB };
    net = installNoNetwork({
      respond: (url) => (url in files ? new Response(files[url], { status: 200 }) : new Response('', { status: 404 })),
    });
    vi.resetModules();
    const main = await import('../src/main');
    dom.byId('sample-button').dispatch('click');
    await wait(() => main.state.blendingEnabled);
    expect(main.state.blendingEnabled).toBe(true);
    const page = dom.byId('app');
    const panel = page.querySelector('#audio-panel');
    const el = (id: string) => panel.querySelector(`#${id}`);
    const select = el('sel-audio-source');
    for (const choice of ['uploaded track', 'clip audio', 'generated beat']) {
      select.value = choice;
      select.dispatch('change');
    }
    el('rng-audio-volume').value = '30';
    el('rng-audio-volume').dispatch('input');
    el('chk-audio-mute').checked = true;
    el('chk-audio-mute').dispatch('change');
    el('chk-audio-mute').checked = false;
    el('chk-audio-mute').dispatch('change');
    el('chk-accents').checked = false;
    el('chk-accents').dispatch('change');
    el('chk-accents').checked = true;
    el('chk-accents').dispatch('change');
    page.querySelector('#btn-play').dispatch('click');
    page.querySelector('#btn-pause').dispatch('click');
    // Node has no AudioContext, so Play reports audio unavailable and starts nothing.
    expect(typeof (globalThis as { AudioContext?: unknown }).AudioContext).toBe('undefined');
    expect(el('audio-error').textContent).toMatch(/not available/i);
    expect(net.calls.map((c) => `${c.api} ${c.method} ${c.url}`).sort()).toEqual([
      'fetch GET /samples/a.json',
      'fetch GET /samples/b.json',
    ]);
    expect(net.calls.every((c) => c.body === null)).toBe(true);
    net.assertNoMediaData();
  }, 30000);
});
describe('M3: decodeLocalAudio decodes a local File only', () => {
  it('reads the File in memory through a fake BaseAudioContext and makes no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const { decodeLocalAudio } = await import('../src/audio/crossfade');
    const decoded: unknown[] = [];
    const fakeBuffer = { duration: 2 } as unknown as AudioBuffer;
    const ctx = {
      decodeAudioData: async (data: ArrayBuffer) => { decoded.push(data); return fakeBuffer; },
    } as unknown as BaseAudioContext;
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'song.wav', { type: 'audio/wav' });
    expect(await decodeLocalAudio(ctx, file)).toBe(fakeBuffer);
    expect(decoded).toHaveLength(1);
    expect((decoded[0] as ArrayBuffer).byteLength).toBe(4);
    const failing = { decodeAudioData: async () => { throw new Error('bad'); } } as unknown as BaseAudioContext;
    expect(await decodeLocalAudio(failing, file)).toBeNull();
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });
});
describe('M3: source scan of the audio panel, beat and crossfade modules', () => {
  const files = [
    'src/audio/audioSource.ts',
    'src/audio/beatSchedule.ts',
    'src/audio/crossfade.ts',
    'src/audio/generatedBeat.ts',
    'src/ui/audioPanel.ts',
  ];
  const entries = Object.entries(sources).map(([p, text]) => [p.replace('../', ''), text] as const);
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const FORBIDDEN = /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|new\s+Audio\s*\(|\bHTMLAudioElement\b|https?:\/\/|\.(mp3|wav|ogg|m4a|aac|flac)\b/i;
  it('scans all five files', () => {
    for (const f of files) expect(entries.some(([p]) => p === f)).toBe(true);
  });
  it('uses no network API, new Audio or audio URL', () => {
    const offenders = files
      .map((f) => [f, stripComments(entries.find(([p]) => p === f)![1])] as const)
      .filter(([, code]) => FORBIDDEN.test(code))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
  });
});

// ---- M4 (task 5.7): share video panel and recorder (Requirements 2.1, 2.3, 2.4, 33.6) ----
// The browser-side check that no request leaves 127.0.0.1 during a real recording lives in the
// recording integration test of task 5.6 (test/recordingIntegration.test.ts). It is not repeated here.
// These scenarios cover what runs in Node: the Share panel under the fake DOM, the recorder with
// injected browser objects, and a source scan of the two M4 modules.
describe('M4: Share panel under the fake DOM (Requirements 2.1, 2.3, 2.4)', () => {
  let dom: ReturnType<typeof installFakeDom>;
  beforeEach(() => { dom = installFakeDom(); });
  afterEach(() => { dom.uninstall(); });

  it('shows "not supported", hides the record controls and makes no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const { mountSharePanel } = await import('../src/ui/sharePanel');
    const { NOT_SUPPORTED_MESSAGE } = await import('../src/share/recorder');
    const root = new FakeElement();
    const panel = mountSharePanel(root as unknown as HTMLElement, {
      canvas: {} as HTMLCanvasElement,
      outputLengthSeconds: () => 5,
      blocker: () => null,
      openAudioTap: () => ({ error: 'no audio' }),
      audioClockMs: () => 0,
      restartPlayback: () => {},
      lockControls: () => {},
    });
    panel.refresh();
    expect(root.querySelector('#share-support-message').textContent).toBe(NOT_SUPPORTED_MESSAGE);
    expect(root.querySelector('#share-support-message').textContent).toMatch(/not supported/i);
    expect(root.querySelector('#share-controls').hidden).toBe(true);
    expect(panel.isRecording()).toBe(false);
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });
});

describe('M4: createRecorder with injected browser objects (Requirements 2.1, 2.3, 2.4, 33.6)', () => {
  it('produces a Blob and an object URL and sends nothing', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const { createRecorder } = await import('../src/share/recorder');
    const timers: Array<() => void> = [];
    const chunk = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/webm' });
    const rec: any = { state: 'inactive', mimeType: 'video/webm;codecs=vp9,opus', ondataavailable: null, onstop: null, onerror: null };
    rec.start = () => { rec.state = 'recording'; };
    rec.stop = () => { rec.state = 'inactive'; rec.ondataavailable?.({ data: chunk }); rec.onstop?.(); };
    const track = { stop() {} };
    const canvas: any = { captureStream: () => ({ getVideoTracks: () => [track] }) };
    const destination: any = { stream: { getAudioTracks: () => [{}] } };
    const created: string[] = [];
    const handle = createRecorder(canvas, destination, 'video/webm', {
      outputLengthSeconds: 3,
      chosen: 'WebM',
      restartPlayback: () => {},
      now: () => 0,
      setTimeout: (fn) => { timers.push(fn); return timers.length; },
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      createMediaRecorder: () => rec,
      createStream: (t) => ({ tracks: t }) as unknown as MediaStream,
      verifyDeps: {
        createObjectURL: (b) => { const u = URL.createObjectURL(b); created.push(u); return u; },
        revokeObjectURL: (u) => URL.revokeObjectURL(u),
        loadVideo: async () => ({ videoWidth: 640, duration: 3 }),
        decodeAudio: async () => ({ length: 100, duration: 3 }),
      },
    });
    const done = new Promise<import('../src/share/recorder').RecordingResult>((res, rej) => {
      handle.onComplete(res);
      handle.onError(rej);
    });
    handle.start();
    timers[0]();
    const result = await done;

    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.blob.size).toBeGreaterThan(0);
    expect(result.objectUrl).toMatch(/^blob:/);
    expect(created).toContain(result.objectUrl);
    expect(result.fileName).toBe('mashup.webm');
    URL.revokeObjectURL(result.objectUrl!);
    expect(net.calls).toEqual([]); // the Recording stays in the browser
    net.assertNoMediaData();
  });
});

describe('M4: source scan of src/share/recorder.ts and src/ui/sharePanel.ts', () => {
  const files = ['src/share/recorder.ts', 'src/ui/sharePanel.ts'];
  const entries = Object.entries(sources).map(([p, text]) => [p.replace('../', ''), text] as const);
  const stripComments = (s: string): string => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const code = (f: string): string => stripComments(entries.find(([p]) => p === f)![1]);
  const FORBIDDEN: Array<[string, RegExp]> = [
    ['fetch', /\bfetch\s*\(/],
    ['XMLHttpRequest', /XMLHttpRequest/],
    ['WebSocket', /WebSocket/],
    ['sendBeacon', /sendBeacon/],
    ['EventSource', /EventSource/],
    ['importScripts', /importScripts/],
    ['navigator.share', /navigator\s*(\??\.|\[)\s*['"]?(share|canShare)\b/],
    ['http(s) URL', /https?:\/\//i],
  ];

  it('scans both files', () => {
    for (const f of files) expect(entries.some(([p]) => p === f)).toBe(true);
  });

  it.each(FORBIDDEN)('uses no %s', (_name, pattern) => {
    const offenders = files.filter((f) => pattern.test(code(f)));
    expect(offenders).toEqual([]);
  });
});

// ---- Final release (task 9.6): Spooky beat and recording from a window (Requirements 2.1, 2.3, 2.4) ----
describe('Final release: Spooky beat and window recording (Requirements 2.1, 2.3, 2.4)', () => {
  it('starts, reschedules, seeks and stops a Spooky beat with no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const { startGeneratedBeat } = await import('../src/audio/generatedBeat');
    const { buildBeatSchedule } = await import('../src/audio/beatSchedule');
    const { estimateMotionTempo } = await import('../src/extract/motionTempo');
    const { parseSampleClip } = await import('../src/extract/sampleClip');
    const { fillGaps } = await import('../src/extract/smoothing');
    const { raw } = parseSampleClip(sampleA, 'a.json');
    const { filled } = fillGaps(raw.frames);
    const est = await estimateMotionTempo({ frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) });
    expect(est).not.toBeNull(); // the BPM comes from the estimator, not from the test
    const schedule = buildBeatSchedule(est!.bpm, est!.beatTimes, [], { startSeconds: 4, endSeconds: 5 }, 20);

    // A stand-in AudioContext: every node is a permissive stub, so no sound and no network is involved.
    const made = { oscillators: 0 };
    const stub = (): any => new Proxy(function () {}, { get: (_t, p) => (p === 'then' ? undefined : p === 'value' ? 0 : stub()), apply: () => stub(), set: () => true });
    const base: Record<string, unknown> = {
      currentTime: 0,
      sampleRate: 44100,
      state: 'running',
      destination: stub(),
      createBuffer: (ch: number, len: number) => ({ length: len, numberOfChannels: ch, sampleRate: 44100, getChannelData: () => new Float32Array(len) }),
      createOscillator: () => { made.oscillators++; return stub(); },
      addEventListener() {},
      removeEventListener() {},
    };
    const ctx = new Proxy(base, { get: (t, p) => (p in t ? t[p as string] : () => stub()) }) as unknown as AudioContext;
    const handle = startGeneratedBeat(ctx, schedule, 0, { style: 'spooky', workingBpm: est!.bpm, destination: stub() });
    handle.setSchedule(schedule, est!.bpm);
    handle.seekTo(2);
    handle.stop();
    expect(made.oscillators).toBeGreaterThan(0); // the Spooky voices ran
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });

  it('records a window (start 12 s, 8 s long) with no network call', async () => {
    net = installNoNetwork({ respond: () => new Response('ok') });
    const { createRecorder } = await import('../src/share/recorder');
    const timers: Array<{ fn: () => void; ms: number }> = [];
    const chunk = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/webm' });
    const rec: any = { state: 'inactive', mimeType: 'video/webm', ondataavailable: null, onstop: null, onerror: null };
    rec.start = () => { rec.state = 'recording'; };
    rec.stop = () => { rec.state = 'inactive'; rec.ondataavailable?.({ data: chunk }); rec.onstop?.(); };
    const canvas: any = { captureStream: () => ({ getVideoTracks: () => [{ stop() {} }] }) };
    const destination: any = { stream: { getAudioTracks: () => [{}] } };
    const starts: number[] = [];
    const handle = createRecorder(canvas, destination, 'video/webm', {
      outputLengthSeconds: 40,
      chosen: 'WebM',
      window: { startSeconds: 12, endSeconds: 20 },
      restartPlayback: (s) => { starts.push(s); },
      now: () => 0,
      setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
      clearTimeout: () => {},
      setInterval: () => 0,
      clearInterval: () => {},
      createMediaRecorder: () => rec,
      createStream: (t) => ({ tracks: t }) as unknown as MediaStream,
      verifyDeps: {
        createObjectURL: (b) => URL.createObjectURL(b),
        revokeObjectURL: (u) => URL.revokeObjectURL(u),
        loadVideo: async () => ({ videoWidth: 640, duration: 8 }),
        decodeAudio: async () => ({ length: 100, duration: 8 }),
      },
    });
    const done = new Promise<import('../src/share/recorder').RecordingResult>((res, rej) => { handle.onComplete(res); handle.onError(rej); });
    handle.start();
    expect(starts).toEqual([12]);
    expect(timers[0].ms).toBe(8000);
    timers[0].fn();
    const result = await done;
    expect(result.blob.size).toBeGreaterThan(0);
    URL.revokeObjectURL(result.objectUrl!);
    expect(net.calls).toEqual([]);
    net.assertNoMediaData();
  });
});
