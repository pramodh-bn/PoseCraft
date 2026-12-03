// Minimal DOM stand-in so src/main.ts and src/ui/blendPage.ts run under Node without a browser.
// It only implements what those two modules touch. Drawing calls go to a no-op context.

type Listener = (e: unknown) => void;

const noopCtx = new Proxy({}, {
  get: (_t, prop) => (prop === 'canvas' ? {} : () => ({ width: 0 })),
  set: () => true,
});

let idRegistry: Map<string, FakeElement> | null = null;

export class FakeElement {
  textContent = '';
  innerHTML = '';
  value = '';
  valueAsNumber = 0;
  checked = true;
  disabled = false;
  min = '';
  max = '';
  width = 0;
  height = 0;
  files: unknown[] | null = null;
  style: Record<string, string> = {};
  dataset: Record<string, string> = {};
  children: FakeElement[] = [];
  private listeners = new Map<string, Listener[]>();
  private classes = new Set<string>();
  private selected = new Map<string, FakeElement>();
  classList = {
    toggle: (c: string, on?: boolean) => { if (on ?? !this.classes.has(c)) this.classes.add(c); else this.classes.delete(c); },
    add: (c: string) => { this.classes.add(c); },
    remove: (c: string) => { this.classes.delete(c); },
    contains: (c: string) => this.classes.has(c),
  };
  addEventListener(type: string, fn: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  dispatch(type: string): void {
    for (const fn of this.listeners.get(type) ?? []) fn({ target: this });
  }
  querySelector(sel: string): FakeElement {
    let e = this.selected.get(sel);
    if (!e) { e = new FakeElement(); this.selected.set(sel, e); }
    return e;
  }
  appendChild(c: FakeElement): FakeElement { this.children.push(c); return c; }
  // Needed by the tempo panel (src/ui/tempoPanel.ts), which builds its controls with createElement.
  hidden = false;
  options: FakeElement[] = [];
  attributes: Record<string, string> = {};
  setAttribute(name: string, value: string): void {
    this.attributes[name] = value;
    if (name === 'id') idRegistry?.set(value, this); // lets tests reach controls built with createElement
  }
  append(...cs: unknown[]): void { for (const c of cs) this.children.push(c as FakeElement); }
  getContext(): unknown { return noopCtx; }
}

/** Installs document, window, requestAnimationFrame and friends. Returns an uninstall function. */
export function installFakeDom(): { byId: (id: string) => FakeElement; uninstall: () => void } {
  const g = globalThis as unknown as Record<string, unknown>;
  const names = ['document', 'window', 'requestAnimationFrame', 'cancelAnimationFrame'];
  const saved = names.map((n) => [n, Object.getOwnPropertyDescriptor(globalThis, n)] as const);
  const elements = new Map<string, FakeElement>();
  const byId = (id: string): FakeElement => {
    let e = elements.get(id);
    if (!e) { e = new FakeElement(); elements.set(id, e); }
    return e;
  };
  idRegistry = elements;
  const define = (n: string, value: unknown): void => {
    Object.defineProperty(globalThis, n, { value, configurable: true, writable: true });
  };
  define('document', { getElementById: byId, createElement: () => new FakeElement(), createTextNode: () => new FakeElement() });
  define('window', { devicePixelRatio: 1 });
  define('requestAnimationFrame', () => 0); // no animation loop in Node
  define('cancelAnimationFrame', () => {});
  return {
    byId,
    uninstall(): void {
      idRegistry = null;
      for (const [n, d] of saved) {
        if (d) Object.defineProperty(globalThis, n, d); else delete g[n];
      }
    },
  };
}
