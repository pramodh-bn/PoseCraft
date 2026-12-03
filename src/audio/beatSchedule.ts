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
 * Extension point (task 4.4, cuttable): the optional `accentPoints` argument and the
 * 'accent-kick' events are added to the result of `regularGrid` below, after it. Clip A
 * accents apply before `transitionWindow.startSeconds`, Clip B accents after
 * `transitionWindow.endSeconds`. Nothing of that is implemented here.
 */
export function buildBeatSchedule(
  workingBpm: number,
  clipABeatTimesOutput: number[],
  clipBBeatTimesOutput: number[],
  // Used only by the accent extension (4.4). The regular grid ignores the window.
  _transitionWindow: { startSeconds: number; endSeconds: number },
  totalLengthSeconds: number,
): BeatEvent[] {
  if (!Number.isFinite(workingBpm) || workingBpm <= 0) return [];
  if (!Number.isFinite(totalLengthSeconds) || totalLengthSeconds <= 0) return [];
  const interval = 60 / workingBpm;
  const first = firstBeatAtOrAfterZero(interval, clipABeatTimesOutput, clipBBeatTimesOutput);
  return regularGrid(first, interval, totalLengthSeconds);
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
