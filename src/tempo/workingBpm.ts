// Working_BPM selection (stage M1, Requirements 10, 13.9, 13.10, 16.7, 16.9, 20).
// Pure and deterministic: no DOM, no network. The result is always a Clip_BPM, an
// Octave_Alternative of one, or the user override. No BPM is built in.

import {
  MOTION_BPM_MAX,
  MOTION_BPM_MIN,
  SCALING_TIE_MARGIN,
  SPEED_SCALE_MAX,
  SPEED_SCALE_MIN,
  TEMPO_TOLERANCE,
  type ClipTempoView,
  type WorkingTempo,
} from './tempoTypes';

type ClipId = 'A' | 'B';
type OctaveInterpretation = WorkingTempo['interpretationA'];

/** Candidates closer than this (BPM) count as the same value. */
const DUPLICATE_BPM = 0.05;
/** Slack for floating-point error at the edges of the Speed_Scale_Range. */
const SCALE_EPSILON = 1e-9;

interface Participant {
  id: ClipId;
  bpm: number;
  confidence: number;
  /** Clip_BPM plus its Octave_Alternatives (none for a manual Clip). */
  values: number[];
  /** Octave exponent k of each entry of alues (0 = Clip_BPM, 1 = x2, -1 = /2). */
  ks: number[];
}

interface Candidate {
  bpm: number;
  origins: Set<ClipId>;
  exact: boolean;
  scaleA: number;
  scaleB: number;
  interpretationA: OctaveInterpretation;
  interpretationB: OctaveInterpretation;
  total: number;
  confidence: number;
}

function participant(id: ClipId, v: ClipTempoView): Participant | null {
  if (v.source === 'none' || v.clipBpm === null || !Number.isFinite(v.clipBpm) || v.clipBpm <= 0) {
    return null;
  }
  const c = v.clipBpm;
  const values = [c];
  const ks = [0];
  if (v.source !== 'manual') {
    for (const [alt, k] of [[c * 2, 1], [c / 2, -1]] as const) {
      if (alt >= MOTION_BPM_MIN && alt <= MOTION_BPM_MAX) {
        values.push(alt);
        ks.push(k);
      }
    }
  }
  const confidence = v.confidence !== null && Number.isFinite(v.confidence) ? v.confidence : 0;
  return { id, bpm: c, confidence, values, ks };
}

/** Index into `values` of the element closest to `w` in log distance (first wins ties). */
function nearestIndex(p: Participant, w: number): number {
  let best = 0;
  let bestD = Math.abs(Math.log(w / p.values[0]));
  for (let i = 1; i < p.values.length; i++) {
    const d = Math.abs(Math.log(w / p.values[i]));
    if (d < bestD) {
      best = i;
      bestD = d;
    }
  }
  return best;
}

function scaleFor(p: Participant | null, w: number): number {
  return p ? w / p.values[nearestIndex(p, w)] : 1;
}

/** Octave exponent of the interpretation scaleFor uses at `w` (0 without a participant). */
function interpretationFor(p: Participant | null, w: number): OctaveInterpretation {
  return p ? (p.ks[nearestIndex(p, w)] as OctaveInterpretation) : 0;
}

/**
 * Interpretation in the fallback (scales are 1): the one whose BPM matches `w` within
 * TEMPO_TOLERANCE, otherwise 0 (the clip's own tempo).
 */
function fallbackInterpretation(p: Participant | null, w: number | null): OctaveInterpretation {
  if (!p || w === null || !(w > 0)) return 0;
  const i = nearestIndex(p, w);
  return Math.abs(Math.log(w / p.values[i])) <= TEMPO_TOLERANCE ? (p.ks[i] as OctaveInterpretation) : 0;
}

function feasible(s: number): boolean {
  return s >= SPEED_SCALE_MIN - SCALE_EPSILON && s <= SPEED_SCALE_MAX + SCALE_EPSILON;
}

function totalOf(sa: number, sb: number): number {
  return Math.abs(Math.log(sa)) + Math.abs(Math.log(sb));
}

function buildCandidates(parts: Participant[], a: Participant | null, b: Participant | null): Candidate[] {
  const raw: { bpm: number; id: ClipId; exact: boolean; confidence: number }[] = [];
  for (const p of parts) {
    for (const v of p.values) {
      raw.push({ bpm: v, id: p.id, exact: v === p.bpm, confidence: p.confidence });
    }
  }
  raw.sort((x, y) => x.bpm - y.bpm || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));

  // Merge values closer than DUPLICATE_BPM to the first value of the group.
  const groups: (typeof raw)[] = [];
  for (const r of raw) {
    const g = groups[groups.length - 1];
    if (g && r.bpm - g[0].bpm < DUPLICATE_BPM) g.push(r);
    else groups.push([r]);
  }

  return groups.map((g) => {
    // Representative BPM: an exact value (highest Confidence, then lowest) when any, else the lowest.
    const exacts = g.filter((r) => r.exact);
    const rep =
      exacts.length > 0
        ? exacts.reduce((best, r) => (r.confidence > best.confidence ? r : best))
        : g[0];
    const bpm = rep.bpm;
    const scaleA = scaleFor(a, bpm);
    const scaleB = scaleFor(b, bpm);
    return {
      bpm,
      origins: new Set(g.map((r) => r.id)),
      exact: exacts.length > 0,
      scaleA,
      scaleB,
      interpretationA: interpretationFor(a, bpm),
      interpretationB: interpretationFor(b, bpm),
      total: totalOf(scaleA, scaleB),
      confidence: Math.max(...g.map((r) => r.confidence)),
    };
  });
}

/** Tie-break order of design step 6. Negative means `x` wins. */
function compareTie(x: Candidate, y: Candidate): number {
  if (x.confidence !== y.confidence) return y.confidence - x.confidence;
  if (x.exact !== y.exact) return x.exact ? -1 : 1;
  const xa = x.origins.has('A');
  const ya = y.origins.has('A');
  if (xa !== ya) return xa ? -1 : 1;
  return x.bpm - y.bpm;
}

function result(partial: Partial<WorkingTempo>): WorkingTempo {
  return {
    bpm: null,
    origin: 'none',
    scaleA: 1,
    scaleB: 1,
    interpretationA: 0,
    interpretationB: 0,
    totalScaling: 0,
    derivedFrom: null,
    warning: null,
    computedScaleA: null,
    computedScaleB: null,
    fallbackReason: null,
    fallbackClip: null,
    offerBarBoundaryCut: false,
    ...partial,
  };
}

function fallback(
  bpm: number | null,
  computedA: number,
  computedB: number,
  reason: 'override' | 'higher-confidence-clip',
  clip: ClipId | null,
  pa: Participant | null,
  pb: Participant | null,
): WorkingTempo {
  return result({
    bpm,
    origin: 'fallback',
    scaleA: 1,
    scaleB: 1,
    interpretationA: fallbackInterpretation(pa, bpm),
    interpretationB: fallbackInterpretation(pb, bpm),
    totalScaling: 0,
    derivedFrom: reason === 'override' ? 'user' : clip,
    warning: 'out-of-range',
    computedScaleA: computedA,
    computedScaleB: computedB,
    fallbackReason: reason,
    fallbackClip: reason === 'higher-confidence-clip' ? clip : null,
    offerBarBoundaryCut: true,
  });
}

export function selectWorkingBpm(
  a: ClipTempoView,
  b: ClipTempoView,
  override: number | null,
): WorkingTempo {
  const pa = participant('A', a);
  const pb = participant('B', b);
  const parts = [pa, pb].filter((p): p is Participant => p !== null);

  // 1. Override (16.7, 16.9).
  if (override !== null && Number.isFinite(override) && override > 0) {
    if (parts.length === 0) {
      return result({ bpm: override, origin: 'override', derivedFrom: 'user' });
    }
    const sa = scaleFor(pa, override);
    const sb = scaleFor(pb, override);
    if (feasible(sa) && feasible(sb)) {
      return result({
        bpm: override,
        origin: 'override',
        scaleA: sa,
        scaleB: sb,
        interpretationA: interpretationFor(pa, override),
        interpretationB: interpretationFor(pb, override),
        totalScaling: totalOf(sa, sb),
        derivedFrom: 'user',
      });
    }
    return fallback(override, sa, sb, 'override', null, pa, pb);
  }

  // 3. No Clip participates (13.10).
  if (parts.length === 0) return result({});

  // 2. One Clip participates (13.9).
  if (parts.length === 1) {
    const p = parts[0];
    return result({ bpm: p.bpm, origin: 'single-clip', derivedFrom: p.id });
  }

  // 4 to 6. Candidate_Set, feasibility, tie rules.
  const candidates = buildCandidates(parts, pa, pb);
  const ok = candidates.filter((c) => feasible(c.scaleA) && feasible(c.scaleB));
  if (ok.length > 0) {
    const best = Math.min(...ok.map((c) => c.total));
    const tied = ok.filter((c) => c.total <= best + SCALING_TIE_MARGIN).sort(compareTie);
    const pick = tied[0];
    const derivedFrom = pick.origins.size === 2 ? 'both' : pick.origins.has('A') ? 'A' : 'B';
    return result({
      bpm: pick.bpm,
      origin: 'auto',
      scaleA: pick.scaleA,
      scaleB: pick.scaleB,
      interpretationA: pick.interpretationA,
      interpretationB: pick.interpretationB,
      totalScaling: pick.total,
      derivedFrom,
    });
  }

  // 7. Out-of-range fallback (20.3): computed scales come from the nearest candidate.
  const nearest = [...candidates].sort((x, y) => x.total - y.total || compareTie(x, y))[0];
  const [first, second] = parts;
  const higher = second.confidence > first.confidence ? second : first; // A when equal
  return fallback(higher.bpm, nearest.scaleA, nearest.scaleB, 'higher-confidence-clip', higher.id, pa, pb);
}
