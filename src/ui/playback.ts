import type { Clip, TransitionSettings } from '../blend/types';

/** Playback rate in frames per second (Sample_Rate, Requirement 7.3). */
export const PLAYBACK_FPS = 30;

const MS_PER_FRAME = 1000 / PLAYBACK_FPS;

/** Pure playback state over the Output_Timeline (Requirements 7.2 to 7.6). */
export interface PlaybackState {
  /** Current output frame index, an integer in [0, length - 1] (0 when length is 0). */
  frame: number;
  playing: boolean;
  /** Number of frames on the Output_Timeline. */
  length: number;
  /** Elapsed time carried over between advance calls, in ms, in [0, MS_PER_FRAME). */
  carryMs: number;
}

function clampFrame(frame: number, length: number): number {
  if (length <= 0 || !Number.isFinite(frame)) return 0;
  return Math.min(Math.max(Math.round(frame), 0), length - 1);
}

export function createPlaybackState(length: number): PlaybackState {
  return { frame: 0, playing: false, length: Math.max(0, Math.floor(length)), carryMs: 0 };
}

/** Starts playback. From the last frame it restarts at frame 0. No-op on an empty timeline. */
export function play(state: PlaybackState): PlaybackState {
  if (state.length <= 0) return state;
  const atEnd = state.frame >= state.length - 1;
  return { ...state, playing: true, frame: atEnd ? 0 : state.frame, carryMs: 0 };
}

/**
 * Fractional playback position in frames, clamped to [0, length - 1] (Requirement 49.1). A paused or
 * scrubbed state has no carry, so its position is the exact integer frame (49.6).
 */
export function playbackPosition(s: PlaybackState): number {
  if (s.length <= 0) return 0;
  const p = s.frame + (s.playing ? s.carryMs / MS_PER_FRAME : 0);
  return Math.min(Math.max(p, 0), s.length - 1);
}

/** The Pose_Frame number nearest to the playback position, for the Frame_Readout and scrub bar (49.10). */
export function nearestFrame(s: PlaybackState): number {
  return clampFrame(Math.round(playbackPosition(s)), s.length);
}

/** Holds all views at the nearest Pose_Frame (Requirements 7.4, 49.6). */
export function pause(state: PlaybackState): PlaybackState {
  return { ...state, frame: nearestFrame(state), playing: false, carryMs: 0 };
}

/**
 * Sets the position from a clock reading in seconds (the audio clock, Requirement 49.13): position =
 * seconds * PLAYBACK_FPS, split into the integer frame and the carry. Stops at the last frame like `advance`.
 * Does nothing while paused.
 */
export function followClock(state: PlaybackState, seconds: number): PlaybackState {
  if (!state.playing || !Number.isFinite(seconds)) return state;
  const position = Math.max(0, seconds * PLAYBACK_FPS);
  const last = state.length - 1;
  const frame = Math.floor(position + 1e-6);
  if (frame >= last) return { ...state, frame: Math.max(last, 0), playing: false, carryMs: 0 };
  return { ...state, frame, carryMs: Math.max(0, (position - frame) * MS_PER_FRAME) };
}

/** Moves to a frame (clamped and rounded); playing state is kept unless the frame is the last one (Requirement 7.5). */
export function scrub(state: PlaybackState, frame: number): PlaybackState {
  const f = clampFrame(frame, state.length);
  const atEnd = state.length > 0 && f >= state.length - 1;
  return { ...state, frame: f, carryMs: 0, playing: state.playing && !atEnd };
}

/** Applies a new timeline length (e.g. after a settings change), keeping the frame in range. */
export function setLength(state: PlaybackState, length: number): PlaybackState {
  const len = Math.max(0, Math.floor(length));
  const f = clampFrame(state.frame, len);
  const atEnd = len > 0 && f >= len - 1;
  return { ...state, length: len, frame: f, playing: state.playing && !atEnd && len > 0 };
}

/**
 * Advances by `dtMs` of wall-clock time at PLAYBACK_FPS while playing. Stops (pauses) on
 * reaching the last frame (Requirements 7.3, 7.6). Does nothing while paused.
 */
export function advance(state: PlaybackState, dtMs: number): PlaybackState {
  if (!state.playing || !(dtMs > 0)) return state;
  const total = state.carryMs + dtMs;
  const steps = Math.floor(total / MS_PER_FRAME);
  const carry = total - steps * MS_PER_FRAME;
  const last = state.length - 1;
  const frame = state.frame + steps;
  if (frame >= last) return { ...state, frame: Math.max(last, 0), playing: false, carryMs: 0 };
  return { ...state, frame, carryMs: carry };
}

/** A view frame index: Clip A frame i, holding the last A frame beyond the end (Requirements 7.9, 7.15). */
export function viewFrameIndexA(i: number, clipA: Clip): number {
  return Math.min(i, clipA.frames.length - 1);
}

/**
 * Clip B frame bStart + i - transitionStart, holding the first B frame while the index is
 * below 0 and the last once beyond the end (Requirements 7.9, 7.15). Display only: it
 * never alters the Blender's mapping.
 */
export function viewFrameIndexB(i: number, clipB: Clip, s: TransitionSettings): number {
  const raw = s.bStart + i - s.transitionStart;
  return Math.min(Math.max(raw, 0), clipB.frames.length - 1);
}

/** Fractional version of `viewFrameIndexA`: same clamp, position kept fractional (Requirement 49.1). */
export function viewPositionA(position: number, clipA: Clip): number {
  return Math.min(position, clipA.frames.length - 1);
}

/** Fractional version of `viewFrameIndexB`: same offset and clamps, position kept fractional. */
export function viewPositionB(position: number, clipB: Clip, s: TransitionSettings): number {
  const raw = s.bStart + position - s.transitionStart;
  return Math.min(Math.max(raw, 0), clipB.frames.length - 1);
}
