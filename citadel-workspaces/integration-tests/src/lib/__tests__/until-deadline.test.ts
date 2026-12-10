/**
 * An inner wait takes what is left of its caller's budget, never a fixed share of it.
 *
 * A fixed inner wait ends the caller early whenever the page is slower than that one wait
 * (revealNode, run 48161460283), and runs past the caller when the budget is smaller than it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { untilDeadline } from '../utils.js';

describe('the time an inner wait is given', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is what is left of the caller budget, more than a fixed step', () => {
    expect(untilDeadline(Date.now() + 55_000, 5_000)).toBe(55_000);
  });

  it('is no more than what is left, so a small budget is not overrun', () => {
    vi.advanceTimersByTime(4_000);
    expect(untilDeadline(1_000_000 + 15_000, 1_000)).toBe(11_000);
  });

  it('is never less than the floor, even at or past the deadline', () => {
    expect(untilDeadline(Date.now() + 2_000, 5_000)).toBe(5_000);
    expect(untilDeadline(Date.now() - 30_000, 5_000)).toBe(5_000);
  });
});
