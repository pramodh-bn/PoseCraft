// Tempo panel (stage M1, Requirements 5.1, 5.6, 9, 13.5, 13.8, 16 to 18, 20.10, 20.11, 20.13).
// The text and the model are pure functions (no DOM, no network) so they can be tested
// under Node. `mountTempoPanel` is the only part that touches the DOM, and it never sends
// video, audio or landmark data anywhere.

import { stepOctave } from '../tempo/beatGrid';
import {
  INITIAL_TAP_STATE,
  doubleOverride,
  halveOverride,
  isManualBpmInRange,
  parseBpmField,
  tap,
  type TapState,
} from '../tempo/tapTempo';
import { resolveClipTempo, isLowConfidence } from '../tempo/tempoSource';
import {
  BEAT_OFFSET_LIMIT_MS,
  LOW_CONFIDENCE_THRESHOLD,
  SPEED_SCALE_MAX,
  SPEED_SCALE_MIN,
  type ClipTempo,
  type ClipTempoView,
  type TempoSourceName,
  type WorkingTempo,
} from '../tempo/tempoTypes';
import { selectWorkingBpm } from '../tempo/workingBpm';

export type ClipId = 'A' | 'B';

/** Everything the panel shows is a function of this (design "Panel (9)"). */
export interface TempoPanelInput {
  /** Null while the Clip is not loaded. */
  a: ClipTempo | null;
  b: ClipTempo | null;
  /** Working_BPM_Override, or null for automatic. */
  override: number | null;
  hasAudioA: boolean;
  hasAudioB: boolean;
  durationA?: number;
  durationB?: number;
}

export interface SourceOption {
  value: TempoSourceName | 'auto';
  label: string;
  disabled: boolean;
}

export interface ClipPanelModel {
  id: ClipId;
  loaded: boolean;
  view: ClipTempoView;
  sourceText: string;
  bpmText: string;
  confidenceText: string;
  /** 0 to 1 for the bar. */
  confidenceValue: number;
  lowConfidenceMessage: string | null;
  noBeatMessage: string | null;
  /** True when the manual controls should be highlighted (13.5). */
  highlightManual: boolean;
  offsetText: string;
  beatOffsetMs: number;
  selectedSource: TempoSourceName | 'auto';
  sourceOptions: SourceOption[];
  /** The separate-audio-file input is offered (15.1). */
  offerAudioFile: boolean;
}

export interface PairPanelModel {
  working: WorkingTempo;
  bpmText: string;
  /** "selected automatically" or "set by you" (9.1). */
  modeText: string;
  scaleAText: string;
  scaleBText: string;
  totalScalingText: string;
  derivedText: string;
  warningText: string | null;
  fallbackExplanation: string | null;
  offerBarBoundaryCut: boolean;
  canReset: boolean;
}

export interface TempoPanelModel {
  a: ClipPanelModel;
  b: ClipPanelModel;
  pair: PairPanelModel;
}

export const NO_BEAT_MESSAGE = 'No beat term is applied, current cut kept.';
export const BAR_BOUNDARY_BUTTON_LABEL = 'Cut on bar boundaries';
export const NO_CLIP_VIEW: ClipTempoView = { source: 'none', clipBpm: null, beatTimes: [], confidence: null };

// ---------------------------------------------------------------------------
// Pure text helpers
// ---------------------------------------------------------------------------

export function formatBpm(bpm: number | null): string {
  return bpm === null || !Number.isFinite(bpm) ? 'none' : `${bpm.toFixed(1)} BPM`;
}

export function formatScale(scale: number | null): string {
  return scale === null || !Number.isFinite(scale) ? 'n/a' : `${scale.toFixed(3)}x`;
}

export function formatConfidence(c: number | null): string {
  return c === null || !Number.isFinite(c) ? 'n/a' : c.toFixed(2);
}

/** Clip_BPM, with the suffix "estimate" for a motion estimate (9.2). */
export function clipBpmText(view: ClipTempoView): string {
  if (view.clipBpm === null) return 'none';
  return view.source === 'motion estimate' ? `${formatBpm(view.clipBpm)} estimate` : formatBpm(view.clipBpm);
}

export function lowConfidenceMessage(confidence: number | null): string {
  return (
    `Low confidence (${formatConfidence(confidence)}, below ${LOW_CONFIDENCE_THRESHOLD}): ` +
    'this tempo may be wrong. Use tap tempo or the BPM field to set it by hand.'
  );
}

export function offsetText(ms: number): string {
  return `${ms > 0 ? '+' : ''}${ms} ms`;
}

function clipName(id: ClipId): string {
  return `Clip ${id}`;
}

function derivedText(w: WorkingTempo): string {
  switch (w.derivedFrom) {
    case 'A':
      return 'Clip A';
    case 'B':
      return 'Clip B';
    case 'both':
      return 'Clip A and Clip B';
    case 'user':
      return 'your setting';
    default:
      return 'none';
  }
}

/**
 * The fallback explanation of Requirement 20.13 (design "Fallback explanation"). Returns null
 * unless the out-of-range warning applies. Four parts: why, computed scales, what happens,
 * which tempo the beat uses and why.
 */
export function explainFallback(a: ClipTempoView, b: ClipTempoView, w: WorkingTempo): string | null {
  if (w.warning !== 'out-of-range') return null;
  const range = `${SPEED_SCALE_MIN}x to ${SPEED_SCALE_MAX}x`;

  const named: string[] = [];
  if (a.clipBpm !== null) named.push(`Clip A is at ${formatBpm(a.clipBpm)}`);
  if (b.clipBpm !== null) named.push(`Clip B is at ${formatBpm(b.clipBpm)}`);
  const why =
    `The tempos of these clips cannot be matched within the allowed speed range of ${range}.` +
    (named.length > 0 ? ` ${named.join(' and ')}.` : '');

  const scales =
    `The closest match needs ${formatScale(w.computedScaleA)} for Clip A and ` +
    `${formatScale(w.computedScaleB)} for Clip B.`;

  const what =
    `Both clips play at their original speed. ` +
    `You can cut on bar boundaries instead (button "${BAR_BOUNDARY_BUTTON_LABEL}").`;

  let beat: string;
  if (w.fallbackReason === 'override') {
    beat = `The generated beat plays at ${formatBpm(w.bpm)}, the tempo you set.`;
  } else {
    const clip = w.fallbackClip ?? 'A';
    beat =
      `The generated beat plays at ${formatBpm(w.bpm)}, the tempo of Clip ${clip}, because that ` +
      `estimate has the higher confidence (Clip A ${formatConfidence(a.confidence)} against ` +
      `Clip B ${formatConfidence(b.confidence)}).`;
  }
  beat += ' The x2, /2, tap and BPM controls can change this.';

  return [why, scales, what, beat].join(' ');
}

// ---------------------------------------------------------------------------
// Pure model
// ---------------------------------------------------------------------------

function sourceOptions(ct: ClipTempo, hasAudio: boolean): SourceOption[] {
  return [
    { value: 'auto', label: 'Automatic', disabled: false },
    { value: 'motion estimate', label: 'Motion estimate', disabled: ct.motion === null },
    { value: 'audio', label: 'Audio', disabled: !(hasAudio && ct.audio !== null) },
    { value: 'manual', label: 'Manual', disabled: ct.manualBpm === null },
  ];
}

function clipModel(
  id: ClipId,
  ct: ClipTempo | null,
  hasAudio: boolean,
  duration: number | undefined,
): ClipPanelModel {
  if (ct === null) {
    return {
      id,
      loaded: false,
      view: NO_CLIP_VIEW,
      sourceText: 'none',
      bpmText: 'none',
      confidenceText: 'n/a',
      confidenceValue: 0,
      lowConfidenceMessage: null,
      noBeatMessage: null,
      highlightManual: false,
      offsetText: offsetText(0),
      beatOffsetMs: 0,
      selectedSource: 'auto',
      sourceOptions: [],
      offerAudioFile: false,
    };
  }
  const view = resolveClipTempo(ct, hasAudio, duration === undefined ? {} : { durationSeconds: duration });
  const low = isLowConfidence(ct, hasAudio);
  const selected: TempoSourceName | 'auto' =
    ct.manualBpm !== null ? 'manual' : ct.chosenSource === 'manual' || ct.chosenSource === 'none' ? 'auto' : ct.chosenSource;
  return {
    id,
    loaded: true,
    view,
    sourceText: view.source,
    bpmText: clipBpmText(view),
    confidenceText: formatConfidence(view.confidence),
    confidenceValue: view.confidence ?? 0,
    lowConfidenceMessage: low ? lowConfidenceMessage(view.confidence) : null,
    noBeatMessage: view.source === 'none' ? NO_BEAT_MESSAGE : null,
    highlightManual: low,
    offsetText: offsetText(ct.beatOffsetMs),
    beatOffsetMs: ct.beatOffsetMs,
    selectedSource: selected,
    sourceOptions: sourceOptions(ct, hasAudio),
    offerAudioFile: !hasAudio,
  };
}

/** One function of both ClipTempo states, the override and the audio flags (design "Panel (9)"). */
export function buildTempoPanelModel(input: TempoPanelInput): TempoPanelModel {
  const a = clipModel('A', input.a, input.hasAudioA, input.durationA);
  const b = clipModel('B', input.b, input.hasAudioB, input.durationB);
  const w = selectWorkingBpm(a.view, b.view, input.override);
  const warningText =
    w.warning === 'out-of-range'
      ? `Warning: the tempos cannot be matched within ${SPEED_SCALE_MIN}x to ${SPEED_SCALE_MAX}x. Both clips play at speed 1.`
      : null;
  return {
    a,
    b,
    pair: {
      working: w,
      bpmText: formatBpm(w.bpm),
      modeText: input.override !== null ? 'set by you' : 'selected automatically',
      scaleAText: formatScale(w.scaleA),
      scaleBText: formatScale(w.scaleB),
      totalScalingText: w.totalScaling.toFixed(3),
      derivedText: derivedText(w),
      warningText,
      fallbackExplanation: explainFallback(a.view, b.view, w),
      offerBarBoundaryCut: w.offerBarBoundaryCut,
      canReset: input.override !== null,
    },
  };
}

// ---------------------------------------------------------------------------
// Pure actions: each returns the next state or a message (5.6)
// ---------------------------------------------------------------------------

export type ClipActionResult = { ok: true; next: ClipTempo } | { ok: false; message: string };

/** Sets a manual BPM (tap or field). The octave exponent restarts at 0 for the new value. */
export function setClipManualBpm(ct: ClipTempo, bpm: number): ClipActionResult {
  if (!isManualBpmInRange(bpm)) return { ok: false, message: 'BPM must be from 40 to 240.' };
  return { ok: true, next: { ...ct, manualBpm: bpm, chosenSource: 'auto', octaveExponent: 0 } };
}

/** Clip-level x2 (delta 1) or /2 (delta -1). Rejected when the result leaves 40 to 240 (17.4). */
export function octaveClip(ct: ClipTempo, view: ClipTempoView, delta: 1 | -1, id: ClipId): ClipActionResult {
  const field = `${clipName(id)} BPM`;
  if (view.clipBpm === null) {
    return { ok: false, message: `${clipName(id)} has no tempo to change. Tap or enter a BPM first.` };
  }
  if (ct.manualBpm !== null) {
    const r = delta === 1 ? doubleOverride(ct.manualBpm, field) : halveOverride(ct.manualBpm, field);
    return r.ok ? { ok: true, next: { ...ct, manualBpm: r.bpm } } : r;
  }
  const base = view.clipBpm / 2 ** ct.octaveExponent;
  const step = stepOctave(base, ct.octaveExponent, delta);
  if (step.rejected) {
    return { ok: false, message: `${field} must stay from 40 to 240 BPM, so the ${delta === 1 ? 'x2' : '/2'} step was not applied.` };
  }
  return { ok: true, next: { ...ct, octaveExponent: step.k } };
}

/** Picks the source. A source other than manual clears the manual BPM (design: "Clearing returns to automatic"). */
export function selectClipSource(ct: ClipTempo, value: TempoSourceName | 'auto'): ClipTempo {
  if (value === 'manual') return { ...ct, chosenSource: 'auto' };
  return { ...ct, manualBpm: null, chosenSource: value, octaveExponent: 0 };
}

export function setBeatOffset(ct: ClipTempo, ms: number): ClipTempo {
  const clamped = Math.min(BEAT_OFFSET_LIMIT_MS, Math.max(-BEAT_OFFSET_LIMIT_MS, Math.round(ms / 10) * 10));
  return { ...ct, beatOffsetMs: clamped };
}

export type OverrideResult = { ok: true; override: number } | { ok: false; message: string };

/** Pair-level x2 or /2. Starts from the override, else from the current Working_BPM (17.7). */
export function octaveOverride(override: number | null, workingBpm: number | null, delta: 1 | -1): OverrideResult {
  const start = override ?? workingBpm;
  const field = 'Working BPM';
  if (start === null) return { ok: false, message: `There is no ${field} to change. Tap or enter a BPM first.` };
  const r = delta === 1 ? doubleOverride(start, field) : halveOverride(start, field);
  return r.ok ? { ok: true, override: r.bpm } : r;
}

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------

export interface TempoPanelHandlers {
  onClipTempoChange(id: ClipId, next: ClipTempo): void;
  /** Null removes the override (reset to automatic, 16.8). */
  onOverrideChange(next: number | null): void;
  /** Separate audio file for a Clip (15.1). */
  onAudioFile?(id: ClipId, file: File): void;
  onBarBoundaryCut?(): void;
  /** The message was dismissed (Dismiss button or a new action), so the owner can drop what it stored. */
  onMessageDismissed?(): void;
}

export interface TempoPanel {
  /** Re-renders synchronously from the input (well inside 200 ms, 9.4). */
  update(input: TempoPanelInput): void;
  /** Shows a failure in the live region until dismissed or a new action starts. */
  showMessage(message: string): void;
  dismissMessage(): void;
  /** Disables the controls that change the cut, for example while recording. */
  setDisabled(disabled: boolean): void;
}

type Attrs = Record<string, string>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (text !== undefined) e.textContent = text;
  return e;
}

function button(id: string, label: string, ariaLabel?: string): HTMLButtonElement {
  return el('button', { type: 'button', id, 'aria-label': ariaLabel ?? label }, label);
}

function labelled<T extends HTMLElement>(id: string, text: string, control: T): HTMLLabelElement {
  const l = el('label', { for: id }, text);
  l.appendChild(control);
  return l;
}

function row(...children: HTMLElement[]): HTMLElement {
  const r = el('div', { class: 'tempo-row' });
  for (const c of children) r.appendChild(c);
  return r;
}

function setText(e: HTMLElement, text: string): void {
  if (e.textContent !== text) e.textContent = text;
}

function setHidden(e: HTMLElement, hidden: boolean): void {
  e.hidden = hidden;
}

interface ClipControls {
  section: HTMLElement;
  notLoaded: HTMLElement;
  body: HTMLElement;
  source: HTMLElement;
  bpm: HTMLElement;
  confText: HTMLElement;
  meter: HTMLMeterElement;
  low: HTMLElement;
  none: HTMLElement;
  manualRow: HTMLElement;
  adv: HTMLDetailsElement;
  field: HTMLInputElement;
  select: HTMLSelectElement;
  slider: HTMLInputElement;
  offsetOut: HTMLElement;
  audioRow: HTMLElement;
  controls: HTMLElement[];
  tap: TapState;
}

export function mountTempoPanel(root: HTMLElement, handlers: TempoPanelHandlers): TempoPanel {
  let input: TempoPanelInput = { a: null, b: null, override: null, hasAudioA: false, hasAudioB: false };
  let model = buildTempoPanelModel(input);
  let disabled = false;
  let pairTap: TapState = INITIAL_TAP_STATE;

  root.textContent = '';
  const panel = el('section', { class: 'panel tempo-panel', 'aria-labelledby': 'tempo-heading' });
  panel.appendChild(el('h2', { id: 'tempo-heading' }, 'Tempo'));
  panel.appendChild(el('p', { class: 'hint' }, "PoseCraft estimates each dancer's tempo from their movement and picks one beat for the mashup."));

  // One live region for failures (5.6).
  const live = el('div', { class: 'tempo-live', role: 'status', 'aria-live': 'polite', id: 'tempo-live' });
  const liveText = el('span', { id: 'tempo-live-text' });
  const dismiss = button('tempo-dismiss', 'Dismiss', 'Dismiss message');
  live.appendChild(liveText);
  live.appendChild(dismiss);
  live.hidden = true;
  const showMessage = (m: string): void => {
    liveText.textContent = m;
    live.hidden = false;
  };
  const dismissMessage = (): void => {
    liveText.textContent = '';
    live.hidden = true;
    handlers.onMessageDismissed?.();
  };
  dismiss.addEventListener('click', dismissMessage);

  const cur = (id: ClipId): ClipTempo | null => (id === 'A' ? input.a : input.b);
  const startAction = (): void => dismissMessage();

  function buildClip(id: ClipId): ClipControls {
    const p = `tempo-${id.toLowerCase()}`;
    const section = el('div', { class: 'tempo-clip', role: 'group', 'aria-label': `${clipName(id)} tempo` });
    section.appendChild(el('h3', {}, clipName(id)));
    const notLoaded = el('div', { class: 'status' }, 'Not loaded.');
    const body = el('div');
    const source = el('span', { id: `${p}-source` });
    const bpm = el('span', { id: `${p}-bpm` });
    const confText = el('span', { id: `${p}-confidence` });
    const meter = el('meter', {
      id: `${p}-meter`,
      min: '0',
      max: '1',
      low: String(LOW_CONFIDENCE_THRESHOLD),
      'aria-label': `${clipName(id)} confidence`,
    });
    const low = el('div', { class: 'warning', id: `${p}-low` });
    const none = el('div', { class: 'clamp', id: `${p}-none` });

    const facts = el('dl', { class: 'tempo-facts' });
    const fact = (term: string, tip: string, ...vals: Node[]): void => {
      facts.appendChild(el('dt', { title: tip }, term));
      const dd = el('dd');
      for (const v of vals) dd.appendChild(v);
      facts.appendChild(dd);
    };
    fact('Found by', 'Tempo source', source);
    fact('Tempo', 'Clip_BPM', bpm);
    fact('How sure', 'Confidence', confText, document.createTextNode(' '), meter);

    const tapBtn = button(`${p}-tap`, 'Tap', `Tap tempo for ${clipName(id)}`);
    const field = el('input', { type: 'text', inputmode: 'decimal', id: `${p}-field`, autocomplete: 'off' });
    const fieldLabel = labelled(`${p}-field`, `${clipName(id)} BPM (40 to 240) `, field);
    const setBtn = button(`${p}-set`, 'Set', `Set ${clipName(id)} BPM from the field`);
    const x2 = button(`${p}-x2`, 'x2', `Double ${clipName(id)} BPM`);
    const half = button(`${p}-half`, '/2', `Halve ${clipName(id)} BPM`);
    const manualRow = row(tapBtn, fieldLabel, setBtn, x2, half);
    manualRow.classList.add('tempo-manual');

    const select = el('select', { id: `${p}-source-select` });
    for (const v of ['auto', 'motion estimate', 'audio', 'manual']) {
      select.appendChild(el('option', { value: v }, v));
    }
    const selectLabel = labelled(`${p}-source-select`, 'Use tempo from ', select);

    const slider = el('input', {
      type: 'range',
      id: `${p}-offset`,
      min: String(-BEAT_OFFSET_LIMIT_MS),
      max: String(BEAT_OFFSET_LIMIT_MS),
      step: '10',
      value: '0',
    });
    const offsetOut = el('output', { for: `${p}-offset`, id: `${p}-offset-out` }, offsetText(0));
    const sliderLabel = labelled(`${p}-offset`, `${clipName(id)} beat shift `, slider);
    const resetOffset = button(`${p}-offset-reset`, 'Reset offset', `Reset ${clipName(id)} beat offset to 0`);

    const audioInput = el('input', { type: 'file', accept: 'audio/*', id: `${p}-audio` });
    const audioRow = row(labelled(`${p}-audio`, `${clipName(id)} music file `, audioInput));

    const adv = el('details', { class: 'adv' });
    adv.appendChild(el('summary', {}, 'Fix the tempo by hand (tap, BPM, shift, music file)'));
    adv.append(manualRow, row(selectLabel), row(sliderLabel, offsetOut, resetOffset), audioRow);
    body.append(facts, low, none, adv);
    section.append(notLoaded, body);

    const controls: HTMLElement[] = [tapBtn, field, setBtn, x2, half, select, slider, resetOffset];

    const c: ClipControls = {
      section, notLoaded, body, source, bpm, confText, meter, low, none, manualRow, adv,
      field, select, slider, offsetOut, audioRow, controls, tap: INITIAL_TAP_STATE,
    };

    const change = (r: ClipActionResult): void => {
      if (r.ok) handlers.onClipTempoChange(id, r.next);
      else showMessage(r.message);
    };

    tapBtn.addEventListener('click', () => {
      startAction();
      const ct = cur(id);
      if (!ct) return;
      c.tap = tap(c.tap, performance.now(), `${clipName(id)} BPM`);
      if (c.tap.message) showMessage(c.tap.message);
      else if (c.tap.bpm !== null) change(setClipManualBpm(ct, c.tap.bpm));
    });
    const commitField = (): void => {
      startAction();
      const ct = cur(id);
      if (!ct) return;
      const r = parseBpmField(field.value, `${clipName(id)} BPM field`);
      if (r.ok) change(setClipManualBpm(ct, r.bpm));
      else showMessage(r.message);
    };
    setBtn.addEventListener('click', commitField);
    field.addEventListener('keydown', (e) => {
      if ((e as KeyboardEvent).key === 'Enter') commitField();
    });
    const octave = (delta: 1 | -1): void => {
      startAction();
      const ct = cur(id);
      if (!ct) return;
      const m = id === 'A' ? model.a : model.b;
      change(octaveClip(ct, m.view, delta, id));
    };
    x2.addEventListener('click', () => octave(1));
    half.addEventListener('click', () => octave(-1));
    select.addEventListener('change', () => {
      startAction();
      const ct = cur(id);
      if (ct) handlers.onClipTempoChange(id, selectClipSource(ct, select.value as TempoSourceName | 'auto'));
    });
    slider.addEventListener('input', () => {
      startAction();
      const ct = cur(id);
      if (ct) handlers.onClipTempoChange(id, setBeatOffset(ct, Number(slider.value)));
    });
    resetOffset.addEventListener('click', () => {
      startAction();
      const ct = cur(id);
      if (ct) handlers.onClipTempoChange(id, setBeatOffset(ct, 0));
    });
    audioInput.addEventListener('change', () => {
      startAction();
      const f = audioInput.files?.[0];
      if (f && handlers.onAudioFile) handlers.onAudioFile(id, f);
    });
    return c;
  }

  const clipA = buildClip('A');
  const clipB = buildClip('B');
  const clipWrap = el('div', { class: 'tempo-clips' });
  clipWrap.append(clipA.section, clipB.section);

  // Pair section.
  const pairSection = el('div', { class: 'tempo-pair', role: 'group', 'aria-label': 'Pair tempo' });
  pairSection.appendChild(el('h3', {}, 'Beat for the whole mashup'));
  const pBpm = el('span', { id: 'tempo-working-bpm' });
  const pMode = el('span', { id: 'tempo-working-mode' });
  const pScaleA = el('span', { id: 'tempo-scale-a' });
  const pScaleB = el('span', { id: 'tempo-scale-b' });
  const pTotal = el('span', { id: 'tempo-total-scaling' });
  const pDerived = el('span', { id: 'tempo-derived' });
  const pFacts = el('dl', { class: 'tempo-facts' });
  const pDetailFacts = el('dl', { class: 'tempo-facts' });
  const addFact = (list: HTMLElement, term: string, tip: string, v: HTMLElement): void => {
    list.appendChild(el('dt', { title: tip }, term));
    const dd = el('dd');
    dd.appendChild(v);
    list.appendChild(dd);
  };
  const pFact = (term: string, tip: string, v: HTMLElement): void => addFact(pFacts, term, tip, v);
  const pDetailFact = (term: string, tip: string, v: HTMLElement): void => addFact(pDetailFacts, term, tip, v);
  pFact('Beat tempo', 'Working_BPM', pBpm);
  pFact('Set by', 'Chosen', pMode);
  pDetailFact('Clip A speed', 'Speed_Scale A', pScaleA);
  pDetailFact('Clip B speed', 'Speed_Scale B', pScaleB);
  pDetailFact('Total speed change', 'Total scaling', pTotal);
  pDetailFact('Taken from', 'Derived from', pDerived);
  const pWarn = el('div', { class: 'warning', id: 'tempo-pair-warning' });
  const pExplain = el('div', { class: 'warning', id: 'tempo-fallback' });
  const barBtn = button('tempo-bar-cut', BAR_BOUNDARY_BUTTON_LABEL);

  const pTap = button('tempo-pair-tap', 'Tap', 'Tap tempo for the Working BPM');
  const pField = el('input', { type: 'text', inputmode: 'decimal', id: 'tempo-pair-field', autocomplete: 'off' });
  const pFieldLabel = labelled('tempo-pair-field', 'Beat tempo in BPM (40 to 240) ', pField);
  const pSet = button('tempo-pair-set', 'Set', 'Set the Working BPM from the field');
  const pX2 = button('tempo-pair-x2', 'x2', 'Double the Working BPM');
  const pHalf = button('tempo-pair-half', '/2', 'Halve the Working BPM');
  const pReset = button('tempo-pair-reset', 'Reset to automatic');
  const pairRow = row(pTap, pFieldLabel, pSet, pX2, pHalf, pReset);
  const pairAdv = el('details', { class: 'adv' });
  pairAdv.appendChild(el('summary', {}, 'Tempo details and hand controls'));
  pairAdv.append(pDetailFacts, pairRow);
  pairSection.append(pFacts, pWarn, pExplain, row(barBtn), pairAdv);
  const pairControls: HTMLElement[] = [pTap, pField, pSet, pX2, pHalf, pReset, barBtn];

  const setOverride = (r: OverrideResult): void => {
    if (r.ok) handlers.onOverrideChange(r.override);
    else showMessage(r.message);
  };
  pTap.addEventListener('click', () => {
    startAction();
    pairTap = tap(pairTap, performance.now(), 'Working BPM');
    if (pairTap.message) showMessage(pairTap.message);
    else if (pairTap.bpm !== null) handlers.onOverrideChange(pairTap.bpm);
  });
  const commitPair = (): void => {
    startAction();
    const r = parseBpmField(pField.value, 'Working BPM field');
    if (r.ok) handlers.onOverrideChange(r.bpm);
    else showMessage(r.message);
  };
  pSet.addEventListener('click', commitPair);
  pField.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') commitPair();
  });
  pX2.addEventListener('click', () => {
    startAction();
    setOverride(octaveOverride(input.override, model.pair.working.bpm, 1));
  });
  pHalf.addEventListener('click', () => {
    startAction();
    setOverride(octaveOverride(input.override, model.pair.working.bpm, -1));
  });
  pReset.addEventListener('click', () => {
    startAction();
    handlers.onOverrideChange(null);
  });
  barBtn.addEventListener('click', () => {
    startAction();
    handlers.onBarBoundaryCut?.();
  });

  panel.append(live, clipWrap, pairSection);
  root.appendChild(panel);

  function renderClip(c: ClipControls, m: ClipPanelModel): void {
    setHidden(c.notLoaded, m.loaded);
    setHidden(c.body, !m.loaded);
    if (!m.loaded) return;
    setText(c.source, m.sourceText);
    setText(c.bpm, m.bpmText);
    setText(c.confText, m.confidenceText);
    c.meter.value = m.confidenceValue;
    setText(c.low, m.lowConfidenceMessage ?? '');
    setHidden(c.low, m.lowConfidenceMessage === null);
    setText(c.none, m.noBeatMessage ?? '');
    setHidden(c.none, m.noBeatMessage === null);
    c.manualRow.classList.toggle('highlight', m.highlightManual);
    if (m.highlightManual) c.adv.open = true; // a low-confidence tempo points the user at the hand controls
    c.select.value = m.selectedSource;
    const opts = Array.from(c.select.options);
    for (const o of m.sourceOptions) {
      const opt = opts.find((x) => x.value === o.value);
      if (opt) {
        opt.disabled = o.disabled;
        opt.textContent = o.label;
      }
    }
    c.slider.value = String(m.beatOffsetMs);
    c.slider.setAttribute('aria-valuetext', m.offsetText);
    setText(c.offsetOut, m.offsetText);
    setHidden(c.audioRow, !(m.offerAudioFile && handlers.onAudioFile));
  }

  function applyDisabled(): void {
    for (const c of [clipA, clipB]) for (const e of c.controls) (e as HTMLButtonElement).disabled = disabled;
    for (const e of pairControls) (e as HTMLButtonElement).disabled = disabled;
    if (!disabled) {
      pReset.disabled = !model.pair.canReset;
      barBtn.disabled = !model.pair.offerBarBoundaryCut;
    }
  }

  function render(): void {
    renderClip(clipA, model.a);
    renderClip(clipB, model.b);
    const p = model.pair;
    setText(pBpm, p.bpmText);
    setText(pMode, p.modeText);
    setText(pScaleA, p.scaleAText);
    setText(pScaleB, p.scaleBText);
    setText(pTotal, p.totalScalingText);
    setText(pDerived, p.derivedText);
    setText(pWarn, p.warningText ?? '');
    setHidden(pWarn, p.warningText === null);
    setText(pExplain, p.fallbackExplanation ?? '');
    setHidden(pExplain, p.fallbackExplanation === null);
    setHidden(barBtn, !p.offerBarBoundaryCut);
    applyDisabled();
  }

  render();

  return {
    update(next: TempoPanelInput): void {
      input = next;
      model = buildTempoPanelModel(input);
      render();
    },
    showMessage,
    dismissMessage,
    setDisabled(d: boolean): void {
      disabled = d;
      applyDisabled();
    },
  };
}
