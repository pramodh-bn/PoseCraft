/** Draw_Budget: the longest allowed time for drawing all visible views once per refresh (Requirement 49.15). */
export const DRAW_BUDGET_MS = 8;
/** Consecutive callbacks over the budget before the page degrades (Requirement 49.16). */
export const DRAW_BUDGET_STREAK = 30;

/** Counts consecutive slow draw callbacks. Degraded mode stays on until `reset()` (new pair). */
export class DrawBudget {
  private slowStreak = 0;
  private isDegraded = false;

  /** Records one callback's draw time. Returns true when degraded mode is on. */
  record(durationMs: number): boolean {
    if (durationMs > DRAW_BUDGET_MS) {
      this.slowStreak++;
      if (this.slowStreak >= DRAW_BUDGET_STREAK) this.isDegraded = true;
    } else {
      this.slowStreak = 0;
    }
    return this.isDegraded;
  }

  get degraded(): boolean {
    return this.isDegraded;
  }

  reset(): void {
    this.slowStreak = 0;
    this.isDegraded = false;
  }
}
