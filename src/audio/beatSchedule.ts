// Generated beat schedule (stage M3, Requirements 28.3, 28.4, 28.7, 31.1 to 31.3).
// Pure and deterministic: no Web Audio, no DOM, no network. The tempo is always the
// Working_BPM passed in (from WorkingTempo or the user). No BPM is built in.

export interface BeatEvent {
  /** Seconds on the Output_Timeline, already through Speed_Scale and Beat_Offset (28.7). */
  timeSeconds: number;
  kind: 'kick' | 'clap' | 'hihat' | 'accent-kick';
}

const KIND_ORDER: Record<BeatEvent['kind'], number> = { kick: 0, clap: 1, hihat: 2, 'accent-kick': 3 };

/**
 * Regular drum grid at one constant interval of 60 / workingBpm across the whole
 * Output_Timeline: kick on every beat, clap on beats 2 and 4 of a 4-beat bar, hi-hat on
 * every half-beat (the on-beat half-beats included).
 *
 * Phase: the first kick is on the first beat of Clip A at or after output time 0. Every
 * later beat is `first + i * interval`, so the Transition_Window is not special-cased
 * (31.1, 31.2) and no tempo ramp exists. If Clip A has no beat times, the grid is phased
 * from the first beat of Clip B (projected back at the same interval), and otherwise
 * starts at 0.
 *
 * Returns [] when there is no usable Working_BPM (28.9) or no timeline length.
 * Events are sorted by time, then kick, clap, hi-hat. Events at or after
 * `totalLengthSeconds` are not emitted.
 *
 * Accents (task 4.4, Requirement 29, cuttable cut order 2): when `accentPoints` is given
 * and `accentsEnabled` is true, 'accent-kick' events are added after the regular grid is
 * built; the grid itself is never changed. `accentPoints.a` / `.b` are Accent_Points
 * already mapped to Output_Timeline seconds (Speed_Scale and Beat_Offset applied by the
 * caller, like the beat times). Clip A accents apply strictly before
 * `transitionWindow.startSeconds`, Clip B accents strictly after `transitionWindow.endSeconds`
 * (29.1). The event time is the mapped Accent_Point time itself, so the 50 ms bound (29.2)
 * holds exactly. An accent within ACCENT_ON_BEAT_TOLERANCE_SECONDS of a regular kick is
 * skipped, because that beat already has a kick (29.1: points "not on a regular beat").
 * Duplicates (within 1 ms) are merged. Accents outside [0, totalLengthSeconds) are dropped.
 * With `accentsEnabled` false or `accentPoints` undefined the result is the plain grid (29.3, 29.4).
 */
export function buildBeatSchedule(
  workingBpm: number,
  clipABeatTimesOutput: number[],
  clipBBeatTimesOutput: number[],
  // Used only for accents. The regular grid ignores the window.
  transitionWindow: { startSeconds: number; endSeconds: number },
  totalLengthSeconds: number,
  accentPoints?: { a: number[]; b: number[] },
  accentsEnabled = true,
): BeatEvent[] {
  if (!Number.isFinite(workingBpm) || workingBpm <= 0) return [];
  if (!Number.isFinite(totalLengthSeconds) || totalLengthSeconds <= 0) return [];
  const interval = 60 / workingBpm;
  const first = firstBeatAtOrAfterZero(interval, clipABeatTimesOutput, clipBBeatTimesOutput);
  const grid = regularGrid(first, interval, totalLengthSeconds);
  if (!accentsEnabled || !accentPoints) return grid;
  const accents = accentKicks(accentPoints, transitionWindow, first, interval, totalLengthSeconds);
  if (accents.length === 0) return grid;
  return grid.concat(accents).sort((x, y) => x.timeSeconds - y.timeSeconds || KIND_ORDER[x.kind] - KIND_ORDER[y.kind]);
}

/** An accent this close to a regular kick is not an extra hit. Well inside the 50 ms bound. */
export const ACCENT_ON_BEAT_TOLERANCE_SECONDS = 0.02;
const ACCENT_DUPLICATE_SECONDS = 0.001;

function accentKicks(
  points: { a: number[]; b: number[] },
  win: { startSeconds: number; endSeconds: number },
  first: number,
  interval: number,
  total: number,
): BeatEvent[] {
  const picked: number[] = [];
  for (const t of points.a) if (t < win.startSeconds) picked.push(t);
  for (const t of points.b) if (t > win.endSeconds) picked.push(t);
  const times = picked.filter((t) => Number.isFinite(t) && t >= 0 && t < total).sort((x, y) => x - y);
  const out: BeatEvent[] = [];
  let last = -Infinity;
  for (const t of times) {
    if (t - last < ACCENT_DUPLICATE_SECONDS) continue;
    // Distance to the nearest regular beat of the grid (beats exist only from `first` on).
    const n = Math.max(0, Math.round((t - first) / interval));
    if (Math.abs(t - (first + n * interval)) <= ACCENT_ON_BEAT_TOLERANCE_SECONDS) continue;
    out.push({ timeSeconds: t, kind: 'accent-kick' });
    last = t;
  }
  return out;
}

function firstBeatAtOrAfterZero(interval: number, a: number[], b: number[]): number {
  const fromA = minNonNegative(a);
  if (fromA !== null) return fromA;
  // Same phase as a Clip B beat, moved back onto the first grid point at or after 0.
  const anyB = b.find((t) => Number.isFinite(t));
  if (anyB !== undefined) {
    const t = anyB - Math.floor(anyB / interval) * interval;
    return t >= 0 && t < interval ? t : 0;
  }
  return 0;
}

function minNonNegative(times: number[]): number | null {
  let best: number | null = null;
  for (const t of times) {
    if (Number.isFinite(t) && t >= 0 && (best === null || t < best)) best = t;
  }
  return best;
}

function regularGrid(first: number, interval: number, total: number): BeatEvent[] {
  const events: BeatEvent[] = [];
  const half = interval / 2;
  for (let h = 0; ; h++) {
    const t = first + h * half;
    if (t >= total) break;
    if (h % 2 === 0) {
      const beat = h / 2;
      events.push({ timeSeconds: t, kind: 'kick' });
      if (beat % 4 === 1 || beat % 4 === 3) events.push({ timeSeconds: t, kind: 'clap' });
    }
    events.push({ timeSeconds: t, kind: 'hihat' });
  }
  return events.sort((x, y) => x.timeSeconds - y.timeSeconds || KIND_ORDER[x.kind] - KIND_ORDER[y.kind]);
}
