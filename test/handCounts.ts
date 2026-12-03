// Hand_Count / Provisional_Count data access and comparison (Requirement 23).
// The counts live in handCounts.json so the owner can replace them without touching test code.
import { TEMPO_TOLERANCE } from '../src/tempo/tempoTypes';
import counts from './handCounts.json';

export interface HandCount {
  bpm: number;
  nearestStandardTempo: string;
  date: string;
}

export interface ProvisionalCount {
  bpm: number;
  range: string;
}

export interface ClipCounts {
  /** `null` until the owner supplies a tap count. */
  hand: HandCount | null;
  provisional: ProvisionalCount | null;
}

export type SampleName = 'a.json' | 'b.json';

export const SAMPLE_NAMES: readonly SampleName[] = ['a.json', 'b.json'];

/** The Standard_Tempo_Range list of the glossary. 140 is a single value. */
export const STANDARD_TEMPO_RANGES: readonly { label: string; lo: number; hi: number }[] = [
  { label: '85-95', lo: 85, hi: 95 },
  { label: '100-110', lo: 100, hi: 110 },
  { label: '120-130', lo: 120, hi: 130 },
  { label: '140', lo: 140, hi: 140 },
  { label: '160-200', lo: 160, hi: 200 },
];

export function getCounts(name: SampleName): ClipCounts {
  const entry = (counts as unknown as Record<string, ClipCounts | undefined>)[name];
  return { hand: entry?.hand ?? null, provisional: entry?.provisional ?? null };
}

/** The Standard_Tempo_Range nearest to a BPM (distance 0 inside a range). Ties go to the lower range. */
export function nearestStandardRange(bpm: number): { label: string; inside: boolean } {
  let best = STANDARD_TEMPO_RANGES[0];
  let bestDist = Infinity;
  for (const r of STANDARD_TEMPO_RANGES) {
    const d = bpm < r.lo ? r.lo - bpm : bpm > r.hi ? bpm - r.hi : 0;
    if (d < bestDist) { best = r; bestDist = d; }
  }
  return { label: best.label, inside: bestDist === 0 };
}

export type Comparison =
  | { kind: 'within'; ratio: number }
  | { kind: 'octave'; ratio: number; remedy: 'x2' | '/2' }
  | { kind: 'outside'; ratio: number };

/** Compares an estimate with a reference BPM. Octave means a factor of 2 or 1/2 within the tolerance. */
export function compareBpm(estimate: number, reference: number, tolerance = TEMPO_TOLERANCE): Comparison {
  const ratio = estimate / reference;
  if (Math.abs(ratio - 1) <= tolerance) return { kind: 'within', ratio };
  if (Math.abs(ratio / 2 - 1) <= tolerance) return { kind: 'octave', ratio, remedy: '/2' };
  if (Math.abs(ratio * 2 - 1) <= tolerance) return { kind: 'octave', ratio, remedy: 'x2' };
  return { kind: 'outside', ratio };
}

export interface ClipReport {
  /** True only for an independent Hand_Count check that passed. A Provisional_Count never sets this. */
  independentPass: boolean;
  /** True when a Hand_Count exists and the estimate does not agree with it (including an Octave_Error). */
  independentFail: boolean;
  lines: string[];
}

/** Builds the per-Clip report and verdict. Without a Hand_Count nothing fails. */
export function evaluateClip(name: string, estimate: number, c: ClipCounts): ClipReport {
  const lines: string[] = [];
  const near = nearestStandardRange(estimate);
  lines.push(
    `${name}: estimate ${estimate.toFixed(1)} BPM; nearest Standard_Tempo_Range ${near.label}` +
      `${near.inside ? ' (inside)' : ' (outside every range)'}`,
  );
  let independentPass = false;
  let independentFail = false;

  if (c.hand) {
    const r = compareBpm(estimate, c.hand.bpm);
    const ownerRange = c.hand.nearestStandardTempo;
    const same = near.label === ownerRange ? 'same range as' : 'different range from';
    if (r.kind === 'within') {
      independentPass = true;
      lines.push(`  estimate agrees with owner hand count (${c.hand.bpm} BPM, ${(Math.abs(r.ratio - 1) * 100).toFixed(1)}% off); ${same} owner's ${ownerRange}`);
    } else if (r.kind === 'octave') {
      independentFail = true;
      lines.push(`  Octave_Error against owner hand count ${c.hand.bpm} BPM (x${r.ratio.toFixed(2)}), not a pass; ${r.remedy} corrects it`);
    } else {
      independentFail = true;
      lines.push(`  estimate disagrees with owner hand count ${c.hand.bpm} BPM (x${r.ratio.toFixed(2)}); ${same} owner's ${ownerRange}`);
    }
  } else {
    lines.push('  no Hand_Count supplied (independent check not run)');
    if (c.provisional) {
      const p = c.provisional;
      const r = compareBpm(estimate, p.bpm);
      const same = near.label === p.range ? 'same range as' : 'different range from';
      if (r.kind === 'within') {
        lines.push(`  estimate agrees with provisional guess (not independent): ${p.bpm} BPM, ${same} provisional ${p.range}`);
      } else if (r.kind === 'octave') {
        lines.push(`  Octave_Error against a provisional guess (not independent): ${p.bpm} BPM (x${r.ratio.toFixed(2)}); ${r.remedy} would reach it; ${same} provisional ${p.range}`);
      } else {
        lines.push(`  estimate disagrees with provisional guess (not independent): ${p.bpm} BPM (x${r.ratio.toFixed(2)}); ${same} provisional ${p.range}`);
      }
    } else {
      lines.push('  no Provisional_Count either');
    }
  }
  return { independentPass, independentFail, lines };
}
