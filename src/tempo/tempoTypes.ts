// Tempo types and constants for the mashup (stage M1).
// Pure TypeScript: no DOM, no network. Every tolerance lives in this file so
// a change to one of them is a single-line edit.

/** Lowest Speed_Scale a clip may be given (Speed_Scale_Range). */
export const SPEED_SCALE_MIN = 0.85;
/** Highest Speed_Scale a clip may be given (Speed_Scale_Range). */
export const SPEED_SCALE_MAX = 1.15;
/** Confidence below this value counts as low confidence. */
export const LOW_CONFIDENCE_THRESHOLD = 0.5;
/** Two total-scaling values closer than this are treated as tied. */
export const SCALING_TIE_MARGIN = 0.005;
/** Relative tolerance for the pose term. */
export const POSE_TERM_TOLERANCE = 0.1;
/** Relative tolerance for matching two tempos. */
export const TEMPO_TOLERANCE = 0.03;
/** Lowest manual BPM (tap or field). */
export const MANUAL_BPM_MIN = 40;
/** Highest manual BPM (tap or field). */
export const MANUAL_BPM_MAX = 240;
/** Lowest BPM a motion estimate may return. */
export const MOTION_BPM_MIN = 60;
/** Highest BPM a motion estimate may return. */
export const MOTION_BPM_MAX = 180;
/**
 * Raw `@audio/beat` confidence that maps to Confidence 1 (design, Spike 2 "Confidence
 * calibration"). Measured on 5 synthetic songs (raw 0.16 to 0.28) and 2 real clips
 * (0.06 to 0.09). Provisional: re-check when real clips with a known tempo arrive.
 */
export const AUDIO_CONFIDENCE_FULL = 0.3;
/** Beat_Offset is limited to -BEAT_OFFSET_LIMIT_MS..BEAT_OFFSET_LIMIT_MS. */
export const BEAT_OFFSET_LIMIT_MS = 500;

export type TempoSourceName = 'motion estimate' | 'audio' | 'manual' | 'none';

export interface TempoEstimate {
  /** 60..180 for motion and audio estimates. */
  bpm: number;
  /** Seconds, in clip time, ascending. */
  beatTimes: number[];
  /** Seconds, in clip time, ascending. */
  accentPoints: number[];
  source: Exclude<TempoSourceName, 'none'>;
  /** 0..1. */
  confidence: number;
}

export interface ClipTempo {
  motion: TempoEstimate | null;
  /** After confidence mapping. */
  audio: TempoEstimate | null;
  /** 40..240, from tap or field. */
  manualBpm: number | null;
  /** 'auto' follows the source chain of Requirement 13. */
  chosenSource: TempoSourceName | 'auto';
  /** Integer k. The x2 and /2 controls change k by +1 and -1. */
  octaveExponent: number;
  /** -500..500 in steps of 10. */
  beatOffsetMs: number;
}

/** Derived, never stored. */
export interface ClipTempoView {
  source: TempoSourceName;
  /** Base bpm * 2^k. */
  clipBpm: number | null;
  /** Grid at clipBpm, shifted by beatOffsetMs. */
  beatTimes: number[];
  confidence: number | null;
}

export interface WorkingTempo {
  bpm: number | null;
  origin: 'auto' | 'override' | 'single-clip' | 'fallback' | 'none';
  /** Speed_Scale_A. */
  scaleA: number;
  scaleB: number;
  /**
   * Octave exponent k in {-1, 0, 1} of the interpretation of each clip's beat view that matches
   * the Working_BPM (x2 = 1, /2 = -1). 0 for exact matches, manual clips and absent clips.
   * In the fallback (scales 1) it is the interpretation whose BPM is within TEMPO_TOLERANCE of
   * the Working_BPM, else 0.
   */
  interpretationA: -1 | 0 | 1;
  interpretationB: -1 | 0 | 1;
  totalScaling: number;
  derivedFrom: 'A' | 'B' | 'both' | 'user' | null;
  /** Carries the computed scales for display. */
  warning: 'out-of-range' | null;
  /** Speed_Scale_A computed before the fallback reset it to 1. Null unless `warning` is set. */
  computedScaleA: number | null;
  /** Speed_Scale_B computed before the fallback reset it to 1. Null unless `warning` is set. */
  computedScaleB: number | null;
  /** Why `bpm` was chosen in the fallback (20.13). */
  fallbackReason: 'higher-confidence-clip' | 'override' | null;
  /** The clip whose Clip_BPM was used, when fallbackReason is 'higher-confidence-clip'. */
  fallbackClip: 'A' | 'B' | null;
  offerBarBoundaryCut: boolean;
}
