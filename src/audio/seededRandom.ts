// Seeded generator shared by the Spooky voices (noise, reverb) and the Spooky melody.
// Kept in its own file so spookySchedule.ts and spookyVoices.ts can both use it without importing each other.

/** Seeded generator in [0, 1). The same seed gives the same sequence on every run (44.16). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
