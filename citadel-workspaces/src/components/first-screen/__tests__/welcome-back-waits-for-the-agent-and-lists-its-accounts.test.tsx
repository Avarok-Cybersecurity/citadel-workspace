/**
 * Two faults of the live "Welcome back" page (owner's report, 2026-12-13).
 *
 * The flash: the page drew the new-device greeting and then redrew as "Welcome back". The wait for
 * the accounts was capped from the moment the screen mounted, and on a cold load fetching and starting
 * the agent client alone outlasts the cap, so the greeting came first on every load. The cap now runs
 * from when the page has reached an agent; until then the placeholder stays, up to a ceiling.
 *
 * The missing account: an account the agent holds, signed out, but absent from the page's saved list
 * (signed out from the page, or never signed in in this browser) had no card. The agent's accounts
 * are now asked for, and listed.
 *
 * MOCKED, at the agent boundary only: useSavedAccounts and useOrphanSessions (round trips to the
 * agent's socket) and FIRST_SCREEN_AGENT (the connection's readiness and GetAccountInformation). The
 * hook's timing and merging, and the settle rule, are real.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { firstScreenLayout, type FirstScreenLayout } from '../first-screen-settle';

const HOST: string = 'stealth.work.avarok.net';
interface World { reachedAt: number; answeredAt: number; agentAccounts: AgentAccount[] }
// Test default: an agent reached at once that answers at once; each case sets its own timing.
const world: World = { reachedAt: 0, answeredAt: 0, agentAccounts: [] };
const at = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
let clock: number = 0;

vi.mock('@/components/account-saved-list', () => ({
  useSavedAccounts: (): Record<string, unknown> => ({
    sessions: clock >= world.answeredAt ? [{ username: 'johndoe', serverAddress: HOST, fullName: 'John Doe' }] : [],
    status: clock >= world.answeredAt ? 'ready' : 'loading', load: vi.fn(async (): Promise<void> => undefined), sync: vi.fn(),
  }),
}));
vi.mock('@/components/useOrphanSessions', () => ({
  useOrphanSessions: (): Record<string, unknown> => ({ sessions: [], answered: clock >= world.answeredAt, loadActiveSessions: vi.fn(async (): Promise<void> => undefined) }),
}));
vi.mock('../first-screen-agent', () => ({
  FIRST_SCREEN_AGENT: {
    reached: (): boolean => world.reachedAt === 0,
    whenReached: (): Promise<void> => at(world.reachedAt),
    accounts: async (): Promise<AgentAccount[]> => { await at(Math.max(0, world.answeredAt - clock)); return world.agentAccounts; },
  },
}));

const { useFirstScreenAccounts }: typeof import('../use-first-screen-accounts') = await import('../use-first-screen-accounts');

beforeEach((): void => { vi.useFakeTimers(); clock = 0; });
afterEach((): void => { cleanup(); vi.useRealTimers(); });

/** Runs the screen for `ms`, recording each layout it draws in order. */
async function layoutsOver(ms: number): Promise<{ layouts: FirstScreenLayout[]; saved: string[] }> {
  const layouts: FirstScreenLayout[] = [];
  const { result, rerender } = renderHook(() => useFirstScreenAccounts());
  const note = (): void => {
    const layout: FirstScreenLayout = firstScreenLayout(result.current.settled, result.current.count);
    if (layouts[layouts.length - 1] !== layout) layouts.push(layout);
  };
  note();
  for (let t: number = 0; t < ms; t += 100) {
    await act(async (): Promise<void> => { clock += 100; await vi.advanceTimersByTimeAsync(100); });
    rerender();
    note();
  }
  return { layouts, saved: result.current.saved.map((card): string => card.username) };
}

describe('the first screen on a slow cold load', () => {
  it('never draws the new-device greeting on its way to "Welcome back"', async () => {
    world.reachedAt = 2_600; world.answeredAt = 2_700; world.agentAccounts = [];
    const { layouts } = await layoutsOver(4_000);
    expect(layouts).toEqual(['pending', 'returning']);
  });

  it('still draws the greeting once an agent is reached and says nothing for the cap (control)', async () => {
    world.reachedAt = 200; world.answeredAt = Number.POSITIVE_INFINITY; world.agentAccounts = [];
    const { layouts } = await layoutsOver(2_000);
    expect(layouts).toEqual(['pending', 'new-device']);
  });

  it('draws the greeting at the ceiling when no agent is ever reached', async () => {
    world.reachedAt = Number.POSITIVE_INFINITY; world.answeredAt = Number.POSITIVE_INFINITY; world.agentAccounts = [];
    const { layouts } = await layoutsOver(9_000);
    expect(layouts).toEqual(['pending', 'new-device']);
  });
});

describe('the first screen with an account only the agent knows', () => {
  it('lists it beside the saved one on the same host', async () => {
    world.reachedAt = 0; world.answeredAt = 0;
    world.agentAccounts = [{ cid: 1n, username: 'johndoe', server: HOST, fullName: 'John Doe' }, { cid: 2n, username: 'nologik', server: HOST, fullName: '' }];
    const { saved } = await layoutsOver(300);
    expect(saved).toEqual(['johndoe', 'nologik']);
  });
});
