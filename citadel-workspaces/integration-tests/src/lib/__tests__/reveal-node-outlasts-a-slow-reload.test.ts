/**
 * revealNode is given a budget, and a sidebar that is slow to draw must not end it early.
 *
 * Shard 1/3 of run 48161460283 (a runner about twice as slow as usual) reloaded a member's
 * page and called revealNode(page, office, 60_000). The sidebar took more than five seconds
 * to draw; the lookup (then the sidebar's own filter, now the top bar's search) waited five
 * seconds for it and threw, which left revealNode's retry loop 5s into a 60s budget. Three
 * attempts, three identical failures, on a tree that had passed the spec hours earlier.
 *
 * The absence check keeps the opposite rule: a search that could never be asked is an error, never
 * "no such node".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Page } from 'playwright';
import { nodeAbsentFromWorkspace, revealNode, SEARCH_NOT_READY } from '../focused-tree.js';
import { loadingSidebarPage } from './doubles/loading-sidebar-page.js';

const OFFICE = 'Files 1796777145511';
/** Past the 5s step wait of the filter lookup, well inside the caller's budget. */
const SLOW_READY_MS = 6_500;

/** Run `work` on the fake clock for `ms`, and say how it settled. */
async function within<T>(ms: number, work: Promise<T>): Promise<{ value?: T; error?: Error }> {
  let settled: { value?: T; error?: Error } | null = null;
  work.then((value: T) => { settled = { value }; }, (error: Error) => { settled = { error }; });
  await vi.advanceTimersByTimeAsync(ms);
  if (settled === null) throw new Error(`still running after ${ms}ms`);
  return settled;
}

describe('reaching a node while the sidebar is still being drawn', () => {
  let page: Page;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('revealNode keeps trying past a sidebar that takes longer than one step to appear', async () => {
    page = loadingSidebarPage({ readyAfterMs: SLOW_READY_MS, office: OFFICE });
    const { value, error } = await within(60_000, revealNode(page, OFFICE, 60_000));
    expect(error).toBeUndefined();
    expect(value).toBe('office-1');
  });

  it('revealNode answers null, not an error, when the sidebar never draws within its budget', async () => {
    page = loadingSidebarPage({ readyAfterMs: Number.POSITIVE_INFINITY, office: OFFICE });
    const { value, error } = await within(30_000, revealNode(page, OFFICE, 20_000));
    expect(error).toBeUndefined();
    expect(value).toBeNull();
  });

  it('the absence check waits out a slow sidebar and then reads the answer of the search', async () => {
    page = loadingSidebarPage({ readyAfterMs: SLOW_READY_MS, office: null });
    const { value, error } = await within(30_000, nodeAbsentFromWorkspace(page, OFFICE, 20_000));
    expect(error).toBeUndefined();
    expect(value).toBe(true);
  });

  it('the absence check is an error, never "absent", when the spaces never appear', async () => {
    page = loadingSidebarPage({ readyAfterMs: Number.POSITIVE_INFINITY, office: null });
    const { error } = await within(30_000, nodeAbsentFromWorkspace(page, OFFICE, 20_000));
    expect(error?.message).toBe(SEARCH_NOT_READY);
  });
});
