// No-network test harness (Existing_Network_Test, Requirements 2.1, 2.3, 2.4).
// Installs spies on fetch, XMLHttpRequest, WebSocket and navigator.sendBeacon, records every
// call, and flags any body that is a Blob, ArrayBuffer, typed array or landmark JSON.
// Later stages add scenarios in noNetwork.test.ts; they reuse installNoNetwork().

export type NetworkApi = 'fetch' | 'XMLHttpRequest' | 'WebSocket' | 'sendBeacon';
export type FlagKind = 'Blob' | 'ArrayBuffer' | 'typed-array' | 'landmark-json';

export interface NetworkCall {
  api: NetworkApi;
  url: string;
  method: string;
  body: unknown;
  /** Reasons this call carries video, audio or landmark data. Empty when it is clean. */
  flags: FlagKind[];
}

const LANDMARK_KEYS = new Set(['landmarks', 'worldLandmarks', 'joints', 'hipScreen', 'frames', 'poseLandmarks']);

/** True when the parsed JSON contains a landmark-like key anywhere (arrays are searched too). */
function hasLandmarkKey(v: unknown, depth = 0): boolean {
  if (depth > 6 || typeof v !== 'object' || v === null) return false;
  if (Array.isArray(v)) return v.slice(0, 5).some((x) => hasLandmarkKey(x, depth + 1));
  for (const [k, x] of Object.entries(v)) {
    if (LANDMARK_KEYS.has(k) || hasLandmarkKey(x, depth + 1)) return true;
  }
  return false;
}

/** Returns every reason `body` counts as video, audio or landmark data. */
export function classifyBody(body: unknown): FlagKind[] {
  const out = new Set<FlagKind>();
  const visit = (b: unknown): void => {
    if (b === null || b === undefined) return;
    if (typeof Blob !== 'undefined' && b instanceof Blob) out.add('Blob'); // File extends Blob
    else if (b instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && b instanceof SharedArrayBuffer)) out.add('ArrayBuffer');
    else if (ArrayBuffer.isView(b)) out.add('typed-array'); // typed arrays and DataView
    else if (typeof b === 'string') {
      try {
        if (hasLandmarkKey(JSON.parse(b))) out.add('landmark-json');
      } catch { /* not JSON, so not landmark JSON */ }
    } else if (typeof FormData !== 'undefined' && b instanceof FormData) {
      for (const [, v] of b.entries()) visit(v);
    } else if (typeof URLSearchParams !== 'undefined' && b instanceof URLSearchParams) {
      for (const [, v] of b.entries()) visit(v);
    } else if (typeof b === 'object') {
      // A structured value passed straight to a call: treat landmark-shaped objects as data.
      if (hasLandmarkKey(b)) out.add('landmark-json');
    }
  };
  visit(body);
  return [...out];
}

export interface NoNetworkOptions {
  /** Answers fetch calls. Without it every fetch rejects, so tests never touch a real network. */
  respond?: (url: string, init?: RequestInit) => Response | Promise<Response>;
}

export interface NoNetworkHandle {
  readonly calls: NetworkCall[];
  /** Calls that carry video, audio or landmark data. */
  flagged(): NetworkCall[];
  /** Throws when any call carried video, audio or landmark data. */
  assertNoMediaData(): void;
  restore(): void;
}

type G = Record<string, unknown>;

export function installNoNetwork(options: NoNetworkOptions = {}): NoNetworkHandle {
  const g = globalThis as unknown as G;
  const calls: NetworkCall[] = [];
  const saved = {
    fetch: g.fetch,
    XMLHttpRequest: g.XMLHttpRequest,
    WebSocket: g.WebSocket,
    navigatorDescriptor: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    sendBeacon: (g.navigator as { sendBeacon?: unknown } | undefined)?.sendBeacon,
  };

  const record = (api: NetworkApi, url: string, method: string, body: unknown): void => {
    calls.push({ api, url, method, body, flags: classifyBody(body) });
  };

  g.fetch = (input: unknown, init?: RequestInit): Promise<Response> => {
    const req = typeof Request !== 'undefined' && input instanceof Request ? input : null;
    const url = req ? req.url : String(input);
    record('fetch', url, (init?.method ?? req?.method ?? 'GET').toUpperCase(), init?.body ?? null);
    if (!options.respond) return Promise.reject(new TypeError('network blocked by test harness'));
    return Promise.resolve(options.respond(url, init));
  };

  class SpyXHR {
    private method = 'GET';
    private url = '';
    open(method: string, url: string | URL): void { this.method = method.toUpperCase(); this.url = String(url); }
    setRequestHeader(): void {}
    send(body?: unknown): void { record('XMLHttpRequest', this.url, this.method, body ?? null); }
    abort(): void {}
    addEventListener(): void {}
  }
  g.XMLHttpRequest = SpyXHR;

  class SpyWebSocket {
    constructor(public url: string | URL) { record('WebSocket', String(url), 'CONNECT', null); }
    send(data: unknown): void { record('WebSocket', String(this.url), 'SEND', data); }
    close(): void {}
    addEventListener(): void {}
  }
  g.WebSocket = SpyWebSocket;

  const sendBeacon = (url: string | URL, data?: unknown): boolean => {
    record('sendBeacon', String(url), 'POST', data ?? null);
    return true;
  };
  const nav = g.navigator as Record<string, unknown> | undefined;
  if (nav) {
    Object.defineProperty(nav, 'sendBeacon', { value: sendBeacon, configurable: true, writable: true });
  } else {
    Object.defineProperty(globalThis, 'navigator', { value: { sendBeacon }, configurable: true, writable: true });
  }

  return {
    calls,
    flagged: () => calls.filter((c) => c.flags.length > 0),
    assertNoMediaData(): void {
      const bad = calls.filter((c) => c.flags.length > 0);
      if (bad.length > 0) {
        throw new Error(`Network call carried media or landmark data: ${bad.map((c) => `${c.api} ${c.url} [${c.flags.join(', ')}]`).join('; ')}`);
      }
    },
    restore(): void {
      g.fetch = saved.fetch;
      g.XMLHttpRequest = saved.XMLHttpRequest;
      g.WebSocket = saved.WebSocket;
      if (saved.navigatorDescriptor) {
        Object.defineProperty(globalThis, 'navigator', saved.navigatorDescriptor);
        if (saved.sendBeacon === undefined) delete (g.navigator as Record<string, unknown>).sendBeacon;
        else (g.navigator as Record<string, unknown>).sendBeacon = saved.sendBeacon;
      } else {
        delete g.navigator;
      }
    },
  };
}
