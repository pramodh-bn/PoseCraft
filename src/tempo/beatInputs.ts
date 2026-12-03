// Beat inputs for the beat-aware cut and the bar-boundary cut (stage M1).
// Pure: no DOM, no network. Each clip's beats are put in the interpretation (octave)
// that selectWorkingBpm chose, so every grid matches the shared working interval.

import { toOutputFrames } from '../blend/timeScale';
import { beatIntervalFrames, type ClipBeats } from '../extract/beatPhase';
import { applyOctave } from './beatGrid';
import type { ClipTempoView, WorkingTempo } from './tempoTypes';

export interface BeatInputs {
  beatsA: ClipBeats;
  beatsB: ClipBeats;
  intervalFrames: number;
}

/**
 * Beats of both clips in the frames of the scaled clips, or null when a clip has no
 * Tempo_Source or there is no Working_BPM. The beat times of each view are thinned (/2) or
 * doubled (x2) by the clip's chosen interpretation before the Speed_Scale is applied.
 */
export function buildBeatInputs(
  a: ClipTempoView,
  b: ClipTempoView,
  working: Pick<WorkingTempo, 'bpm' | 'interpretationA' | 'interpretationB'>,
  scaleA: number,
  scaleB: number,
): BeatInputs | null {
  const bpm = working.bpm;
  if (a.source === 'none' || b.source === 'none' || bpm === null) return null;
  return {
    beatsA: { beatFrames: toOutputFrames(applyOctave(a.beatTimes, working.interpretationA), scaleA) },
    beatsB: { beatFrames: toOutputFrames(applyOctave(b.beatTimes, working.interpretationB), scaleB) },
    intervalFrames: beatIntervalFrames(bpm),
  };
}
