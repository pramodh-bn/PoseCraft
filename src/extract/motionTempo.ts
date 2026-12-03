// Motion tempo estimator (stage M1, Requirement 12). FUSED method of Spike 1:
// min-max normalised ACFenh times COMB over 60..180 BPM in 0.5 steps.
// Pure and deterministic: no DOM, no network, no audio, no constant BPM.

import type { Clip } from '../blend/types';
import type { JointName } from '../blend/skeleton';
import {
  MOTION_BPM_MAX,
  MOTION_BPM_MIN,
  type TempoEstimate,
} from '../tempo/tempoTypes';

const FPS = 30;
/** Fewer usable frames than this (3 seconds) gives null. */
export const MIN_USABLE_FRAMES = 90;
const FLAT_STD = 1e-6;
const BPM_STEP = 0.5;
/** Peaks and sub-analysis results within this ratio count as the same BPM. */
const SAME_BPM_RATIO = 0.06;
const HARMONIC_2 = 0.5;
const HARMONIC_3 = 0.33;
/** Pairs needed before an autocorrelation value is trusted. */
const MIN_ACF_PAIRS = 10;
/** Comb phase search resolution, in frames. */
const PHASE_STEP = 0.25;
const ACCENT_MIN_GAP_S = 0.25;
const SLOWDOWN_WINDOW_S = 0.2;
const LOCAL_MEAN_RADIUS = 15;

const HIPS: JointName[] = ['leftHip', 'rightHip'];
const KNEES: JointName[] = ['leftKnee', 'rightKnee'];
const WRISTS: JointName[] = ['leftWrist', 'rightWrist'];
const ALL_JOINTS: JointName[] = [...HIPS, ...KNEES, ...WRISTS];

interface Signal {
  /** Prepared signal (zero mean, unit deviation). Entries where `valid` is false are 0. */
  x: Float64Array;
  valid: Uint8Array;
}

interface Peak { bpm: number; score: number; }

interface Analysis {
  peaks: Peak[]; // merged, best first
  phase: number; // frames, comb phase at the best BPM
  signal: Signal;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Pelvis-relative speed of the given joints (per second), summed. Index i covers frames i-1 -> i. */
function buildSpeed(clip: Clip, joints: JointName[], from: number, to: number): { v: Float64Array; valid: Uint8Array } {
  const n = to - from;
  const v = new Float64Array(n);
  const valid = new Uint8Array(n);
  for (let i = 1; i < n; i++) {
    const a = from + i - 1;
    const b = from + i;
    if (clip.sources[a] === 'unfilled' || clip.sources[b] === 'unfilled') continue;
    const fa = clip.frames[a];
    const fb = clip.frames[b];
    let sum = 0;
    for (const j of joints) {
      const dx = (fb.joints[j].x - fb.joints.pelvis.x) - (fa.joints[j].x - fa.joints.pelvis.x);
      const dy = (fb.joints[j].y - fb.joints.pelvis.y) - (fa.joints[j].y - fa.joints.pelvis.y);
      const dz = (fb.joints[j].z - fb.joints.pelvis.z) - (fa.joints[j].z - fa.joints.pelvis.z);
      sum += Math.sqrt(dx * dx + dy * dy + dz * dz) * FPS;
    }
    v[i] = sum;
    valid[i] = 1;
  }
  return { v, valid };
}

function movingMean(x: Float64Array, radius: number): Float64Array {
  const n = x.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + x[i];
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    out[i] = (prefix[hi + 1] - prefix[lo]) / (hi - lo + 1);
  }
  return out;
}

/** Steps 1 and 2 of the design. Returns null when the signal is flat. */
function prepare(v: Float64Array, valid: Uint8Array): Signal | null {
  const n = v.length;
  // Fill invalid entries with the local mean of valid ones so they add no spectrum.
  const filled = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (valid[i]) { filled[i] = v[i]; continue; }
    let s = 0;
    let c = 0;
    for (let k = Math.max(0, i - LOCAL_MEAN_RADIUS); k <= Math.min(n - 1, i + LOCAL_MEAN_RADIUS); k++) {
      if (valid[k]) { s += v[k]; c++; }
    }
    filled[i] = c > 0 ? s / c : 0;
  }
  const smooth = movingMean(filled, 1);
  const slow = movingMean(smooth, FPS / 2);
  const x = new Float64Array(n);
  let sum = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    x[i] = smooth[i] - slow[i];
    if (valid[i]) { sum += x[i]; count++; }
  }
  if (count < 2) return null;
  const mean = sum / count;
  let sq = 0;
  for (let i = 0; i < n; i++) if (valid[i]) sq += (x[i] - mean) * (x[i] - mean);
  const std = Math.sqrt(sq / count);
  if (!(std >= FLAT_STD)) return null;
  for (let i = 0; i < n; i++) x[i] = valid[i] ? (x[i] - mean) / std : 0;
  return { x, valid: Uint8Array.from(valid) };
}

/** Value at a fractional index, or NaN when either neighbour is invalid or out of range. */
function sampleAt(s: Signal, pos: number): number {
  const i = Math.floor(pos);
  if (i < 0 || i >= s.x.length) return NaN;
  if (!s.valid[i]) return NaN;
  const f = pos - i;
  if (f === 0) return s.x[i];
  if (i + 1 >= s.x.length || !s.valid[i + 1]) return NaN;
  return s.x[i] * (1 - f) + s.x[i + 1] * f;
}

/** Mean of x[t] * x[t + lag] over pairs where both are valid; 0 when too few pairs. */
function acfAt(s: Signal, lag: number): number {
  let sum = 0;
  let count = 0;
  const n = s.x.length;
  for (let t = 0; t < n; t++) {
    if (!s.valid[t]) continue;
    const other = sampleAt(s, t + lag);
    if (Number.isNaN(other)) continue;
    sum += s.x[t] * other;
    count++;
  }
  return count >= MIN_ACF_PAIRS ? sum / count : 0;
}

/** Best comb score over phase for one period (in frames), and the phase that gives it. */
function combAt(s: Signal, period: number): { score: number; phase: number } {
  let best = -Infinity;
  let bestPhase = 0;
  for (let phase = 0; phase < period; phase += PHASE_STEP) {
    let sum = 0;
    let count = 0;
    for (let pos = phase; pos <= s.x.length - 1; pos += period) {
      const v = sampleAt(s, pos);
      if (Number.isNaN(v)) continue;
      sum += v;
      count++;
    }
    if (count === 0) continue;
    const score = sum / count;
    if (score > best) { best = score; bestPhase = phase; }
  }
  return { score: best === -Infinity ? 0 : best, phase: bestPhase };
}

function minMax(a: Float64Array): Float64Array {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of a) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const out = new Float64Array(a.length);
  const range = hi - lo;
  if (!(range > 0)) return out;
  for (let i = 0; i < a.length; i++) out[i] = (a[i] - lo) / range;
  return out;
}

function sameBpm(a: number, b: number): boolean {
  return Math.abs(a - b) <= SAME_BPM_RATIO * Math.max(a, b);
}

function isOctave(a: number, b: number): boolean {
  return sameBpm(a * 2, b) || sameBpm(a, b * 2);
}

/** Steps 3 of the design on a prepared signal. */
function analyse(signal: Signal): Analysis {
  const count = Math.floor((MOTION_BPM_MAX - MOTION_BPM_MIN) / BPM_STEP) + 1;
  const bpms = new Float64Array(count);
  const acf = new Float64Array(count);
  const comb = new Float64Array(count);
  const phases = new Float64Array(count);
  for (let k = 0; k < count; k++) {
    const bpm = MOTION_BPM_MIN + k * BPM_STEP;
    const period = (60 * FPS) / bpm;
    bpms[k] = bpm;
    acf[k] = acfAt(signal, period) + HARMONIC_2 * acfAt(signal, 2 * period) + HARMONIC_3 * acfAt(signal, 3 * period);
    const c = combAt(signal, period);
    comb[k] = c.score;
    phases[k] = c.phase;
  }
  const na = minMax(acf);
  const nc = minMax(comb);
  const fused = new Float64Array(count);
  for (let k = 0; k < count; k++) fused[k] = na[k] * nc[k];

  const candidates: { k: number; score: number }[] = [];
  for (let k = 0; k < count; k++) {
    const left = k > 0 ? fused[k - 1] : -Infinity;
    const right = k < count - 1 ? fused[k + 1] : -Infinity;
    if (fused[k] >= left && fused[k] > right) candidates.push({ k, score: fused[k] });
  }
  if (candidates.length === 0) candidates.push({ k: 0, score: fused[0] });
  // Highest score first; the lower BPM wins ties.
  candidates.sort((p, q) => q.score - p.score || p.k - q.k);
  const peaks: Peak[] = [];
  let bestK = candidates[0].k;
  for (const c of candidates) {
    if (peaks.some((p) => sameBpm(p.bpm, bpms[c.k]))) continue;
    peaks.push({ bpm: bpms[c.k], score: c.score });
  }
  bestK = Math.round((peaks[0].bpm - MOTION_BPM_MIN) / BPM_STEP);
  return { peaks, phase: phases[bestK], signal };
}

function subAnalysis(clip: Clip, joints: JointName[], from: number, to: number): Analysis | null {
  const { v, valid } = buildSpeed(clip, joints, from, to);
  const sig = prepare(v, valid);
  return sig ? analyse(sig) : null;
}

/** Accent_Points: peaks above 1 std (at least 0.25 s apart) and sharp slowdowns after a peak. */
function findAccents(s: Signal): number[] {
  const { x, valid } = s;
  const n = x.length;
  const peakIdx: number[] = [];
  for (let i = 1; i < n - 1; i++) {
    if (valid[i - 1] && valid[i] && valid[i + 1] && x[i] > 1 && x[i] >= x[i - 1] && x[i] > x[i + 1]) peakIdx.push(i);
  }
  const minGap = ACCENT_MIN_GAP_S * FPS;
  const kept: number[] = [];
  for (const i of [...peakIdx].sort((a, b) => x[b] - x[a] || a - b)) {
    if (kept.every((k) => Math.abs(k - i) >= minGap)) kept.push(i);
  }
  const times = new Set<number>(kept);

  // Sharp slowdown: a local minimum within 0.2 s after a peak, lower by more than 1 std.
  const window = Math.round(SLOWDOWN_WINDOW_S * FPS);
  for (const p of peakIdx) {
    for (let m = p + 1; m <= Math.min(n - 2, p + window); m++) {
      if (!valid[m - 1] || !valid[m] || !valid[m + 1]) continue;
      if (x[m] <= x[m - 1] && x[m] < x[m + 1] && x[p] - x[m] > 1) { times.add(m); break; }
    }
  }
  return [...times].sort((a, b) => a - b).map((i) => i / FPS);
}

/**
 * Estimates the tempo of a Clip from the motion of hips, knees and wrists.
 * Returns null for fewer than 90 usable frames or a flat signal.
 * Yields to the event loop between the six analyses (Requirement 12.9).
 */
export async function estimateMotionTempo(
  clip: Clip,
  onChunk?: (ms: number) => void,
): Promise<TempoEstimate | null> {
  // Optional timing hook: reports the duration of each synchronous chunk between yields.
  let chunkStart = performance.now();
  const endChunk = (): void => { onChunk?.(performance.now() - chunkStart); };
  const total = clip.frames.length;
  let usable = 0;
  for (let i = 0; i < total; i++) if (clip.sources[i] !== 'unfilled') usable++;
  if (usable < MIN_USABLE_FRAMES) return null;

  const full = subAnalysis(clip, ALL_JOINTS, 0, total);
  if (!full) return null;
  const best = full.peaks[0];
  const bpm = best.bpm;

  const cut = Math.floor(total * 0.65);
  const subs: (() => Analysis | null)[] = [
    () => subAnalysis(clip, HIPS, 0, total),
    () => subAnalysis(clip, KNEES, 0, total),
    () => subAnalysis(clip, WRISTS, 0, total),
    () => subAnalysis(clip, ALL_JOINTS, 0, cut),
    () => subAnalysis(clip, ALL_JOINTS, total - cut, total),
  ];
  let stabilitySum = 0;
  for (const run of subs) {
    endChunk();
    await yieldToEventLoop();
    chunkStart = performance.now();
    const a = run();
    if (!a) continue;
    const top = a.peaks[0].bpm;
    if (sameBpm(top, bpm)) stabilitySum += 1;
    else if (isOctave(top, bpm)) stabilitySum += 0.5;
  }
  endChunk();
  const stability = stabilitySum / subs.length;

  const rival = full.peaks.slice(1).find((p) => !sameBpm(p.bpm, bpm) && !isOctave(p.bpm, bpm));
  const margin = rival && best.score > 0 ? (best.score - rival.score) / best.score : 1;
  const confidence = Math.min(1, Math.max(0, 0.5 * stability + 0.5 * margin));

  const duration = (total - 1) / FPS;
  const period = 60 / bpm;
  const beatTimes: number[] = [];
  const first = full.phase / FPS;
  for (let n = 0; first + n * period <= duration + 1e-9; n++) beatTimes.push(first + n * period);

  return {
    bpm,
    beatTimes,
    accentPoints: findAccents(full.signal),
    source: 'motion estimate',
    confidence,
  };
}




