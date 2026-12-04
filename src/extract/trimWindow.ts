/** Analysis_Length: seconds of each source video that are analysed (Requirement 48). */
export const ANALYSIS_LENGTH_SECONDS = 15;
/** Minimum_Clip_Length: shorter videos are rejected (Requirement 48.7). */
export const MIN_CLIP_SECONDS = 3;

export interface TrimInfo {
  startSeconds: number;
  endSeconds: number;
  sourceSeconds: number;
  trimmed: boolean;
}

/**
 * The part of a source video that is analysed. Clip A keeps the last
 * `analysis` seconds, Clip B the first `analysis` seconds, and a source not
 * longer than `analysis` is used whole (Requirements 48.1 to 48.3). A source
 * shorter than `min`, or a non-finite length, is rejected (Requirement 48.7).
 */
export function trimWindow(
  role: 'A' | 'B',
  sourceSeconds: number,
  analysis: number = ANALYSIS_LENGTH_SECONDS,
  min: number = MIN_CLIP_SECONDS,
): TrimInfo | { rejected: string } {
  if (!Number.isFinite(sourceSeconds) || sourceSeconds < min) {
    return { rejected: `The video is ${Number.isFinite(sourceSeconds) ? sourceSeconds.toFixed(1) : 'of unknown'} s long. The minimum is ${min} s.` };
  }
  if (sourceSeconds <= analysis) {
    return { startSeconds: 0, endSeconds: sourceSeconds, sourceSeconds, trimmed: false };
  }
  return role === 'A'
    ? { startSeconds: sourceSeconds - analysis, endSeconds: sourceSeconds, sourceSeconds, trimmed: true }
    : { startSeconds: 0, endSeconds: analysis, sourceSeconds, trimmed: true };
}
