/** Smoothstep ease-in-out: 3t^2 - 2t^3. Maps 0 to 0 and 1 to 1, non-decreasing, max slope 1.5. */
export function easeInOut(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return 3 * c * c - 2 * c * c * c;
}
