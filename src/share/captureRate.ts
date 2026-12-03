// Recording_Frame_Rate choice (Requirements 49.11 and 49.12). Pure; the probe is injected.

/** Candidate capture rates, best first. */
export const CAPTURE_RATES: readonly number[] = [60, 30, 25, 20, 15];

/**
 * Returns the first candidate that `tryRate` accepts, or null when none works.
 * A probe that throws counts as not accepted.
 */
export function chooseCaptureRate(
  tryRate: (rate: number) => boolean,
  rates: readonly number[] = CAPTURE_RATES,
): number | null {
  for (const rate of rates) {
    try {
      if (tryRate(rate) === true) return rate;
    } catch {
      /* try the next rate */
    }
  }
  return null;
}

/**
 * Probe for a canvas: captureStream(rate) must not throw and must give a video track.
 * The tracks are stopped again.
 */
export function canvasCaptureProbe(canvas: {
  captureStream(fps: number): { getVideoTracks(): { stop(): void }[] };
}): (rate: number) => boolean {
  return (rate) => {
    const stream = canvas.captureStream(rate);
    const tracks = stream.getVideoTracks();
    for (const t of tracks) {
      try {
        t.stop();
      } catch {
        /* ignore */
      }
    }
    return tracks.length > 0;
  };
}
