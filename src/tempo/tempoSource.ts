// Tempo-source chain and Clip_BPM (stage M1, Requirements 9 and 13).
// Pure and deterministic: no DOM, no network, no audio library, no built-in BPM.
// Every BPM comes from the motion estimate, the audio estimate or the user.

import { applyOctave, applyOffset, manualGrid, octaveBpm } from './beatGrid';
import {
  LOW_CONFIDENCE_THRESHOLD,
  type ClipTempo,
  type ClipTempoView,
  type TempoEstimate,
  type TempoSourceName,
} from './tempoTypes';
import { isManualBpmInRange } from './tapTempo';

export interface ResolveOptions {
  /**
   * Clip length in seconds, used to size the regular grid of a manual Clip.
   * When omitted, the last beat or accent time of an available estimate is used.
   */
  durationSeconds?: number;
}

export interface ResolvedSource {
  source: TempoSourceName;
  /** The estimate behind the source. Null for `manual` and `none`. */
  estimate: TempoEstimate | null;
  /** Base BPM before the octave exponent. Null for `none`. */
  baseBpm: number | null;
  /** True when a motion estimate with confidence below the threshold is used (13.5). */
  lowConfidence: boolean;
}

const NONE: ResolvedSource = { source: 'none', estimate: null, baseBpm: null, lowConfidence: false };

function usableEstimate(e: TempoEstimate | null | undefined): TempoEstimate | null {
  return e && Number.isFinite(e.bpm) && e.bpm > 0 ? e : null;
}

function confidenceOf(e: TempoEstimate): number {
  return Number.isFinite(e.confidence) ? e.confidence : 0;
}

/**
 * Picks the Tempo_Source (design "Tempo-source chain"):
 * 1. a manual BPM wins (13.6);
 * 2. chosen 'audio' with an audio estimate gives audio (13.3);
 * 3. chosen 'auto' or 'motion estimate' with a motion estimate gives motion, unless its
 *    confidence is below the threshold and audio exists, then audio (13.2, 13.4, 13.5);
 * 4. an audio estimate alone gives audio;
 * 5. otherwise none (13.7).
 * The audio estimate counts only when `hasUsableAudio` is true.
 */
export function selectTempoSource(ct: ClipTempo, hasUsableAudio: boolean): ResolvedSource {
  const motion = usableEstimate(ct.motion);
  const audio = hasUsableAudio ? usableEstimate(ct.audio) : null;

  if (ct.manualBpm !== null && isManualBpmInRange(ct.manualBpm)) {
    return { source: 'manual', estimate: null, baseBpm: ct.manualBpm, lowConfidence: false };
  }
  if (ct.chosenSource === 'audio' && audio) {
    return { source: 'audio', estimate: audio, baseBpm: audio.bpm, lowConfidence: false };
  }
  if (motion && (ct.chosenSource === 'auto' || ct.chosenSource === 'motion estimate')) {
    if (confidenceOf(motion) >= LOW_CONFIDENCE_THRESHOLD) {
      return { source: 'motion estimate', estimate: motion, baseBpm: motion.bpm, lowConfidence: false };
    }
    if (audio) {
      return { source: 'audio', estimate: audio, baseBpm: audio.bpm, lowConfidence: false };
    }
    return { source: 'motion estimate', estimate: motion, baseBpm: motion.bpm, lowConfidence: true };
  }
  if (audio) {
    return { source: 'audio', estimate: audio, baseBpm: audio.bpm, lowConfidence: false };
  }
  return NONE;
}

/** True when the chosen source is a motion estimate below the Low_Confidence_Threshold (13.5). */
export function isLowConfidence(ct: ClipTempo, hasUsableAudio: boolean): boolean {
  return selectTempoSource(ct, hasUsableAudio).lowConfidence;
}

function lastTime(...lists: (readonly number[] | undefined)[]): number {
  let max = 0;
  for (const l of lists) if (l && l.length > 0) max = Math.max(max, l[l.length - 1]);
  return max;
}

/**
 * Returns the Tempo_Source, the Clip_BPM (base * 2^octaveExponent) and the beat times
 * shifted by the Beat_Offset. Source `none` gives a null Clip_BPM and no beat times, so
 * no Beat_Phase_Term applies and the Current_Cut is kept (13.7, 9.3).
 */
export function resolveClipTempo(
  ct: ClipTempo,
  hasUsableAudio: boolean,
  options: ResolveOptions = {},
): ClipTempoView {
  const r = selectTempoSource(ct, hasUsableAudio);
  if (r.source === 'none' || r.baseBpm === null) {
    return { source: 'none', clipBpm: null, beatTimes: [], confidence: null };
  }

  const clipBpm = octaveBpm(r.baseBpm, ct.octaveExponent);

  let base: number[];
  if (r.estimate) {
    base = applyOctave(r.estimate.beatTimes, ct.octaveExponent);
  } else {
    const motion = usableEstimate(ct.motion);
    const audio = hasUsableAudio ? usableEstimate(ct.audio) : null;
    const reference = motion ?? audio;
    const duration =
      options.durationSeconds !== undefined && Number.isFinite(options.durationSeconds)
        ? options.durationSeconds
        : lastTime(motion?.beatTimes, motion?.accentPoints, audio?.beatTimes, audio?.accentPoints);
    base = manualGrid(clipBpm, duration, reference?.beatTimes, reference?.accentPoints);
  }

  return {
    source: r.source,
    clipBpm,
    beatTimes: applyOffset(base, ct.beatOffsetMs),
    confidence: r.estimate ? confidenceOf(r.estimate) : null,
  };
}
