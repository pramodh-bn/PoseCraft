import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Clip } from '../src/blend/types';
import { estimateMotionTempo } from '../src/extract/motionTempo';
import { parseSampleClip } from '../src/extract/sampleClip';
import { fillGaps } from '../src/extract/smoothing';
import type { ClipTempo, ClipTempoView, TempoEstimate } from '../src/tempo/tempoTypes';
import { selectWorkingBpm } from '../src/tempo/workingBpm';
import {
  BAR_BOUNDARY_BUTTON_LABEL,
  NO_BEAT_MESSAGE,
  buildTempoPanelModel,
  clipBpmText,
  explainFallback,
  formatBpm,
  formatConfidence,
  formatScale,
  lowConfidenceMessage,
  mountTempoPanel,
  octaveOverride,
  type TempoPanelInput,
} from '../src/ui/tempoPanel';
import sampleA from '../public/samples/a.json?raw';
import sampleB from '../public/samples/b.json?raw';

function loadSample(json: string, name: string): Clip {
  const { raw } = parseSampleClip(json, name);
  const { filled } = fillGaps(raw.frames);
  return { frames: filled.map((f) => f.pose), sources: filled.map((f) => f.source) };
}

function motion(bpm: number, confidence: number): TempoEstimate {
  return { bpm, beatTimes: [], accentPoints: [], source: 'motion estimate', confidence };
}

function clipTempo(m: TempoEstimate | null, extra: Partial<ClipTempo> = {}): ClipTempo {
  return {
    motion: m,
    audio: null,
    manualBpm: null,
    chosenSource: 'auto',
    octaveExponent: 0,
    beatOffsetMs: 0,
    ...extra,
  };
}

function input(a: ClipTempo | null, b: ClipTempo | null, override: number | null = null): TempoPanelInput {
  return { a, b, override, hasAudioA: false, hasAudioB: false };
}

function view(clipBpm: number | null, confidence: number | null): ClipTempoView {
  return { source: clipBpm === null ? 'none' : 'motion estimate', clipBpm, beatTimes: [], confidence };
}

describe('text helpers', () => {
  it('formats BPM, scale and confidence', () => {
    expect(formatBpm(66.54)).toBe('66.5 BPM');
    expect(formatBpm(null)).toBe('none');
    expect(formatScale(1.4)).toBe('1.400x');
    expect(formatScale(null)).toBe('n/a');
    expect(formatConfidence(0.456)).toBe('0.46');
    expect(formatConfidence(null)).toBe('n/a');
  });

  it('labels a motion estimate Clip_BPM as an estimate and leaves other sources plain', () => {
    expect(clipBpmText({ source: 'motion estimate', clipBpm: 120, beatTimes: [], confidence: 0.8 })).toBe(
      '120.0 BPM estimate',
    );
    expect(clipBpmText({ source: 'manual', clipBpm: 120, beatTimes: [], confidence: null })).toBe('120.0 BPM');
    expect(clipBpmText({ source: 'audio', clipBpm: 100, beatTimes: [], confidence: 0.9 })).toBe('100.0 BPM');
    expect(clipBpmText({ source: 'none', clipBpm: null, beatTimes: [], confidence: null })).toBe('none');
  });
});

describe('clip panel model', () => {
  it('shows the tempo source, estimate label and confidence for a motion estimate', () => {
    const m = buildTempoPanelModel(input(clipTempo(motion(120, 0.8)), null));
    expect(m.a.loaded).toBe(true);
    expect(m.a.sourceText).toBe('motion estimate');
    expect(m.a.bpmText).toBe('120.0 BPM estimate');
    expect(m.a.confidenceText).toBe('0.80');
    expect(m.a.confidenceValue).toBe(0.8);
    expect(m.a.lowConfidenceMessage).toBeNull();
    expect(m.a.highlightManual).toBe(false);
    expect(m.a.noBeatMessage).toBeNull();
    expect(m.b.loaded).toBe(false);
  });

  it('shows the manual source without the estimate label', () => {
    const m = buildTempoPanelModel(input(clipTempo(motion(120, 0.8), { manualBpm: 90 }), null));
    expect(m.a.sourceText).toBe('manual');
    expect(m.a.bpmText).toBe('90.0 BPM');
    expect(m.a.selectedSource).toBe('manual');
  });

  it('shows the low-confidence message and highlights manual controls just below 0.5', () => {
    const m = buildTempoPanelModel(input(clipTempo(motion(120, 0.499)), null));
    expect(m.a.lowConfidenceMessage).toBe(lowConfidenceMessage(0.499));
    expect(m.a.lowConfidenceMessage).toContain('Low confidence');
    expect(m.a.lowConfidenceMessage).toContain('0.50');
    expect(m.a.highlightManual).toBe(true);
  });

  it('shows no low-confidence message at exactly 0.5', () => {
    const m = buildTempoPanelModel(input(clipTempo(motion(120, 0.5)), null));
    expect(m.a.lowConfidenceMessage).toBeNull();
    expect(m.a.highlightManual).toBe(false);
  });

  it('shows the no-beat message when the source is none', () => {
    const m = buildTempoPanelModel(input(clipTempo(null), null));
    expect(m.a.sourceText).toBe('none');
    expect(m.a.bpmText).toBe('none');
    expect(m.a.noBeatMessage).toBe(NO_BEAT_MESSAGE);
    expect(NO_BEAT_MESSAGE).toBe('No beat term is applied, current cut kept.');
  });

  it('does not show the no-beat message for a Clip that is not loaded', () => {
    const m = buildTempoPanelModel(input(null, null));
    expect(m.a.noBeatMessage).toBeNull();
    expect(m.a.sourceOptions).toEqual([]);
  });
});

describe('explainFallback', () => {
  it('returns null when no warning applies', () => {
    const a = view(100, 0.8);
    const b = view(100, 0.6);
    const w = selectWorkingBpm(a, b, null);
    expect(w.warning).toBeNull();
    expect(explainFallback(a, b, w)).toBeNull();
    const m = buildTempoPanelModel(input(clipTempo(motion(100, 0.8)), clipTempo(motion(100, 0.6))));
    expect(m.pair.fallbackExplanation).toBeNull();
    expect(m.pair.warningText).toBeNull();
  });

  it('explains the sample pair fallback from the real estimator output', async () => {
    const estA = await estimateMotionTempo(loadSample(sampleA, 'a.json'));
    const estB = await estimateMotionTempo(loadSample(sampleB, 'b.json'));
    expect(estA).not.toBeNull();
    expect(estB).not.toBeNull();
    // The documented fallback chooses the higher-Confidence Clip. Only the ordering is pinned.
    expect(estA!.confidence).toBeGreaterThan(estB!.confidence);

    const model = buildTempoPanelModel(
      input(clipTempo(estA), clipTempo(estB)),
    );
    const w = model.pair.working;
    expect(w.warning).toBe('out-of-range');
    expect(model.pair.offerBarBoundaryCut).toBe(true);
    expect(model.pair.warningText).toContain('Both clips play at speed 1');

    const text = model.pair.fallbackExplanation;
    expect(text).not.toBeNull();
    // Clip_BPM values of both clips.
    expect(text).toContain(`Clip A is at ${formatBpm(estA!.bpm)}`);
    expect(text).toContain(`Clip B is at ${formatBpm(estB!.bpm)}`);
    // Computed scales.
    expect(text).toContain(`${formatScale(w.computedScaleA)} for Clip A`);
    expect(text).toContain(`${formatScale(w.computedScaleB)} for Clip B`);
    // What happens.
    expect(text).toContain('Both clips play at their original speed');
    expect(text).toContain(`button "${BAR_BOUNDARY_BUTTON_LABEL}"`);
    // The tempo the beat uses, and why.
    expect(text).toContain(`The generated beat plays at ${formatBpm(estA!.bpm)}, the tempo of Clip A`);
    expect(text).toContain('higher confidence');
    expect(text).toContain(`Clip A ${formatConfidence(estA!.confidence)}`);
    expect(text).toContain(`Clip B ${formatConfidence(estB!.confidence)}`);
  });

  it('names Clip B as the beat tempo when B has the higher confidence', () => {
    const a = view(66, 0.6);
    const b = view(95, 0.9);
    const w = selectWorkingBpm(a, b, null);
    expect(w.warning).toBe('out-of-range');
    expect(w.fallbackClip).toBe('B');
    const text = explainFallback(a, b, w)!;
    expect(text).toContain('the tempo of Clip B');
    expect(text).toContain(formatBpm(95));
  });

  it('gives the override as the reason when the user set the tempo', () => {
    const a = view(66, 0.8);
    const b = view(95, 0.6);
    const w = selectWorkingBpm(a, b, 200);
    expect(w.warning).toBe('out-of-range');
    expect(w.fallbackReason).toBe('override');
    const text = explainFallback(a, b, w)!;
    expect(text).toContain(`The generated beat plays at ${formatBpm(200)}, the tempo you set.`);
    expect(text).toContain('Both clips play at their original speed');
    expect(text).toContain(BAR_BOUNDARY_BUTTON_LABEL);
    expect(text).not.toContain('higher confidence');
  });
});

describe('pair model', () => {
  it('reports the automatic and user-set modes', () => {
    const auto = buildTempoPanelModel(input(clipTempo(motion(100, 0.8)), clipTempo(motion(100, 0.6))));
    expect(auto.pair.modeText).toBe('selected automatically');
    expect(auto.pair.canReset).toBe(false);
    const set = buildTempoPanelModel(input(clipTempo(motion(100, 0.8)), clipTempo(motion(100, 0.6)), 100));
    expect(set.pair.modeText).toBe('set by you');
    expect(set.pair.canReset).toBe(true);
  });

  it('rejects a pair x2 that leaves 40 to 240 with a message', () => {
    const r = octaveOverride(200, null, 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Accessible names: a small DOM stand-in, since the project has no jsdom.
// ---------------------------------------------------------------------------

class StubEl {
  textContent = '';
  hidden = false;
  disabled = false;
  value = '';
  attrs = new Map<string, string>();
  children: StubEl[] = [];
  private classes = new Set<string>();
  classList = {
    toggle: (c: string, on?: boolean) => {
      if (on ?? !this.classes.has(c)) this.classes.add(c);
      else this.classes.delete(c);
    },
    add: (c: string) => void this.classes.add(c),
    remove: (c: string) => void this.classes.delete(c),
    contains: (c: string) => this.classes.has(c),
  };
  constructor(readonly tag: string) {}
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  addEventListener(): void {}
  appendChild(c: StubEl): StubEl {
    this.children.push(c);
    return c;
  }
  append(...cs: StubEl[]): void {
    for (const c of cs) this.children.push(c);
  }
  get options(): StubEl[] {
    return this.children.filter((c) => c.tag === 'option');
  }
}

function walk(e: StubEl, out: StubEl[] = []): StubEl[] {
  out.push(e);
  for (const c of e.children) walk(c, out);
  return out;
}

describe('tempo panel controls', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  let saved: PropertyDescriptor | undefined;

  beforeEach(() => {
    saved = Object.getOwnPropertyDescriptor(globalThis, 'document');
    Object.defineProperty(globalThis, 'document', {
      value: {
        createElement: (t: string) => new StubEl(t),
        createTextNode: (t: string) => {
          const n = new StubEl('#text');
          n.textContent = t;
          return n;
        },
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (saved) Object.defineProperty(globalThis, 'document', saved);
    else delete g['document'];
  });

  it('gives every button, input and select an accessible name and offers the bar-boundary button', () => {
    const root = new StubEl('div');
    const panel = mountTempoPanel(root as unknown as HTMLElement, {
      onClipTempoChange: () => {},
      onOverrideChange: () => {},
    });
    panel.update(input(clipTempo(motion(66, 0.8)), clipTempo(motion(95, 0.6))));

    const all = walk(root);
    const labels = all.filter((e) => e.tag === 'label');
    const controls = all.filter((e) => ['button', 'input', 'select'].includes(e.tag));
    expect(controls.length).toBeGreaterThan(10);
    for (const c of controls) {
      const id = c.getAttribute('id');
      const labelled = labels.some((l) => l.getAttribute('for') === id && l.textContent.trim() !== '');
      const name = c.getAttribute('aria-label') ?? (c.tag === 'button' ? c.textContent : '');
      expect(labelled || name.trim() !== '', `control ${id ?? c.tag} has no accessible name`).toBe(true);
    }

    const bar = all.find((e) => e.getAttribute('id') === 'tempo-bar-cut');
    expect(bar?.textContent).toBe(BAR_BOUNDARY_BUTTON_LABEL);
    expect(bar?.hidden).toBe(false);
    const explain = all.find((e) => e.getAttribute('id') === 'tempo-fallback');
    expect(explain?.hidden).toBe(false);
    expect(explain?.textContent).toContain('Both clips play at their original speed');
  });

  it('shows the visible messages in the DOM', () => {
    const root = new StubEl('div');
    const panel = mountTempoPanel(root as unknown as HTMLElement, {
      onClipTempoChange: () => {},
      onOverrideChange: () => {},
    });
    panel.update(input(clipTempo(motion(120, 0.4)), clipTempo(null)));
    const all = walk(root);
    const byId = (id: string): StubEl | undefined => all.find((e) => e.getAttribute('id') === id);
    expect(byId('tempo-a-low')?.hidden).toBe(false);
    expect(byId('tempo-a-low')?.textContent).toBe(lowConfidenceMessage(0.4));
    expect(byId('tempo-b-none')?.hidden).toBe(false);
    expect(byId('tempo-b-none')?.textContent).toBe(NO_BEAT_MESSAGE);
    expect(byId('tempo-a-bpm')?.textContent).toBe('120.0 BPM estimate');
    expect(byId('tempo-a-source')?.textContent).toBe('motion estimate');
  });
});
