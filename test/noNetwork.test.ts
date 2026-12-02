// Existing_Network_Test baseline (Requirements 2.1, 2.3, 2.4). Later stages add scenarios here.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installNoNetwork, classifyBody, type NoNetworkHandle } from './noNetwork';
import { installFakeDom } from './fakeDom';
import { checkModel, MODEL_PATH } from '../src/extract/modelCheck';
import { serializeSampleClip } from '../src/extract/sampleClip';
import type { RawClip } from '../src/extract/poseExtractor';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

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
