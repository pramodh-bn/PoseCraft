// Draw budget (Requirements 49.15, 49.16; task 9.1).
import { describe, expect, it } from 'vitest';
import { DRAW_BUDGET_MS, DRAW_BUDGET_STREAK, DrawBudget } from '../src/ui/drawBudget';

describe('DrawBudget', () => {
  it('uses the proposed values', () => {
    expect(DRAW_BUDGET_MS).toBe(8);
    expect(DRAW_BUDGET_STREAK).toBe(30);
  });

  it('degrades on the 30th consecutive slow callback, not before', () => {
    const b = new DrawBudget();
    for (let i = 0; i < DRAW_BUDGET_STREAK - 1; i++) expect(b.record(DRAW_BUDGET_MS + 1)).toBe(false);
    expect(b.record(DRAW_BUDGET_MS + 1)).toBe(true);
    expect(b.degraded).toBe(true);
  });

  it('counts a callback exactly at the budget as within it', () => {
    const b = new DrawBudget();
    for (let i = 0; i < 100; i++) expect(b.record(DRAW_BUDGET_MS)).toBe(false);
  });

  it('resets the streak on a good callback', () => {
    const b = new DrawBudget();
    for (let i = 0; i < DRAW_BUDGET_STREAK - 1; i++) b.record(20);
    b.record(1);
    for (let i = 0; i < DRAW_BUDGET_STREAK - 1; i++) expect(b.record(20)).toBe(false);
  });

  it('stays degraded after good callbacks until reset()', () => {
    const b = new DrawBudget();
    for (let i = 0; i < DRAW_BUDGET_STREAK; i++) b.record(20);
    expect(b.record(1)).toBe(true);
    b.reset();
    expect(b.degraded).toBe(false);
    expect(b.record(20)).toBe(false);
  });
});
