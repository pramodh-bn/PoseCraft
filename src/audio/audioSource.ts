// Audio source choice (Requirement 27). Pure and deterministic: no DOM, no network, no audio nodes.
// The UI (task 4.13) owns the Web Audio switch; this module only decides which source is active.

export type AudioSourceName = 'clip audio' | 'uploaded track' | 'generated beat';

export interface AudioSourceState {
  active: AudioSourceName;
  /** 'clip audio' / 'uploaded track' appear only when Requirement 30 is not cut and the audio exists. */
  available: AudioSourceName[];
}

export interface AudioSourceResult {
  state: AudioSourceState;
  rejected: boolean;
  message?: string;
}

export interface InitialAudioSourceInput {
  isSamplePair: boolean;
  clipAHasAudio: boolean;
  clipBHasAudio: boolean;
  hasUploadedTrack: boolean;
  /** True when Cut-4 (clip/uploaded audio crossfade, Requirement 30) is applied. */
  crossfadeCut: boolean;
}

const ORDER: AudioSourceName[] = ['clip audio', 'uploaded track', 'generated beat'];

/** The generated beat is always available; the other two are hidden when Cut-4 is applied. */
export function availableAudioSources(input: InitialAudioSourceInput): AudioSourceName[] {
  const out = new Set<AudioSourceName>(['generated beat']);
  if (!input.crossfadeCut) {
    if (input.clipAHasAudio && input.clipBHasAudio) out.add('clip audio');
    if (input.hasUploadedTrack) out.add('uploaded track');
  }
  return ORDER.filter((n) => out.has(n));
}

/**
 * Starting state. Default is the generated beat for the sample pair and for any pair where a
 * Clip lacks Usable_Audio (27.3). Otherwise the clips' own audio is the default when offered.
 */
export function initialAudioSourceState(input: InitialAudioSourceInput): AudioSourceState {
  const available = availableAudioSources(input);
  const useClips =
    !input.isSamplePair && input.clipAHasAudio && input.clipBHasAudio && available.includes('clip audio');
  return { active: useClips ? 'clip audio' : 'generated beat', available };
}

function missingClipsText(a: boolean, b: boolean): string {
  if (!a && !b) return 'Clip A and Clip B have';
  return `Clip ${a ? 'B' : 'A'} has`;
}

/**
 * Request a source change. Exactly one source is active afterwards (27.2). A request for
 * 'clip audio' when either Clip lacks Usable_Audio is rejected with a message naming the Clip,
 * and the previous source stays active (27.7). A source that is not offered is also rejected.
 */
export function selectAudioSource(
  state: AudioSourceState,
  requested: AudioSourceName,
  clipAHasAudio: boolean,
  clipBHasAudio: boolean,
): AudioSourceResult {
  if (requested === 'clip audio' && (!clipAHasAudio || !clipBHasAudio)) {
    return {
      state,
      rejected: true,
      message: `${missingClipsText(clipAHasAudio, clipBHasAudio)} no usable audio; staying on ${state.active}.`,
    };
  }
  if (!state.available.includes(requested)) {
    return {
      state,
      rejected: true,
      message: `"${requested}" is not available; staying on ${state.active}.`,
    };
  }
  if (requested === state.active) return { state, rejected: false };
  return { state: { active: requested, available: state.available }, rejected: false };
}
