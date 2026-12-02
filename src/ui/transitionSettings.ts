import { MAX_TRANSITION_LENGTH, MIN_TRANSITION_LENGTH } from '../blend/constants';
import type { Clip, TransitionSettings } from '../blend/types';

export type SettingControl = keyof TransitionSettings;

const CONTROL_LABEL: Record<SettingControl, string> = {
  transitionStart: 'Transition_Start',
  transitionLength: 'Transition_Length',
  bStart: 'B_Start',
};

export interface ClampResult {
  /** The settings after applying the (rounded and clamped) value. */
  settings: TransitionSettings;
  /** Set when the applied value differs from the requested value; names control, requested and applied. */
  message: string | null;
}

function clamp(value: number, min: number, max: number): number {
  // If the range is empty (invalid current settings), the lower bound wins.
  return Math.max(min, Math.min(max, value));
}

/**
 * Applies one manual setting change: rounds to the nearest whole frame
 * (Requirement 10.13), then clamps to the range for that control
 * (Requirements 10.9 to 10.11), and reports a message naming the control,
 * requested value and applied value whenever they differ (Requirement 10.12).
 * The other two settings are left untouched.
 */
export function applySetting(
  current: TransitionSettings,
  control: SettingControl,
  requested: number,
  clipA: Clip,
  clipB: Clip,
): ClampResult {
  const aFrames = clipA.frames.length;
  const bFrames = clipB.frames.length;

  if (Number.isNaN(requested)) {
    return {
      settings: { ...current },
      message: `${CONTROL_LABEL[control]}: requested value is not a number; kept ${current[control]}`,
    };
  }

  const rounded = Math.round(requested);
  let applied: number;
  switch (control) {
    case 'transitionLength':
      applied = clamp(
        rounded,
        MIN_TRANSITION_LENGTH,
        Math.min(MAX_TRANSITION_LENGTH, aFrames - current.transitionStart, bFrames - current.bStart),
      );
      break;
    case 'transitionStart':
      applied = clamp(rounded, 0, aFrames - current.transitionLength);
      break;
    case 'bStart':
      applied = clamp(rounded, 0, bFrames - current.transitionLength);
      break;
  }

  const settings: TransitionSettings = { ...current, [control]: applied };
  const message =
    applied !== requested
      ? `${CONTROL_LABEL[control]}: requested ${requested}, applied ${applied}`
      : null;
  return { settings, message };
}

/**
 * Re-maps hand-edited Transition_Settings by source time when a Speed_Scale changes
 * (design "Interaction with Transition_Settings"): newStart = round(oldStart * oldScaleA / newScaleA),
 * newBStart = round(oldBStart * oldScaleB / newScaleB), Transition_Length unchanged, then clamped so
 * the Fit_Constraint holds on the new Clips.
 */
export function remapSettingsByScale(
  settings: TransitionSettings,
  oldScaleA: number,
  newScaleA: number,
  oldScaleB: number,
  newScaleB: number,
  clipA: Clip,
  clipB: Clip,
): TransitionSettings {
  const aFrames = clipA.frames.length;
  const bFrames = clipB.frames.length;
  const length = clamp(
    settings.transitionLength,
    MIN_TRANSITION_LENGTH,
    Math.max(MIN_TRANSITION_LENGTH, Math.min(MAX_TRANSITION_LENGTH, aFrames, bFrames)),
  );
  const start = Math.round((settings.transitionStart * oldScaleA) / newScaleA);
  const bStart = Math.round((settings.bStart * oldScaleB) / newScaleB);
  return {
    transitionStart: clamp(start, 0, Math.max(0, aFrames - length)),
    transitionLength: length,
    bStart: clamp(bStart, 0, Math.max(0, bFrames - length)),
  };
}

/** Resets Transition_Settings to the proposed values (Requirement 10.15). */
export function restoreProposed(proposed: TransitionSettings): TransitionSettings {
  return { ...proposed };
}

/**
 * Returns an error naming each clip with fewer than MIN_TRANSITION_LENGTH
 * frames (Requirement 10.14); an empty array means blending may be enabled.
 */
export function clipTooShortErrors(clipA: Clip, clipB: Clip): string[] {
  const errors: string[] = [];
  if (clipA.frames.length < MIN_TRANSITION_LENGTH) {
    errors.push(
      `Clip A has ${clipA.frames.length} frames, fewer than the minimum of ${MIN_TRANSITION_LENGTH}; blending is disabled`,
    );
  }
  if (clipB.frames.length < MIN_TRANSITION_LENGTH) {
    errors.push(
      `Clip B has ${clipB.frames.length} frames, fewer than the minimum of ${MIN_TRANSITION_LENGTH}; blending is disabled`,
    );
  }
  return errors;
}

/**
 * One warning per boundary frame (Clip A `start` and `start + length - 1`,
 * Clip B `bStart` and `bStart + length - 1`) whose source is 'unfilled'
 * (Requirement 10.18). Warns only; never restricts or alters the settings.
 */
export function unfilledBoundaryWarnings(
  settings: TransitionSettings,
  clipA: Clip,
  clipB: Clip,
): string[] {
  const { transitionStart, transitionLength, bStart } = settings;
  const boundaries: Array<[string, Clip, number]> = [
    ['A', clipA, transitionStart],
    ['A', clipA, transitionStart + transitionLength - 1],
    ['B', clipB, bStart],
    ['B', clipB, bStart + transitionLength - 1],
  ];
  const warnings: string[] = [];
  for (const [name, clip, index] of boundaries) {
    if (clip.sources[index] === 'unfilled') {
      warnings.push(`Warning: Clip ${name} frame ${index} is an unfilled frame at a transition boundary`);
    }
  }
  return warnings;
}
