/**
 * The first screen's accounts come from whichever agent answered when it was drawn. While the
 * installed agent restarts (an update), the page runs on the in-page agent, which has none, and
 * "Welcome back" became the new-device greeting: the account was gone until a later reload, though
 * the installed agent still held it (harness, 2026-12-13). So every time the page's connection to an
 * agent comes up, the screen asks again.
 *
 * MOCKED: useSavedAccounts, useOrphanSessions and FIRST_SCREEN_AGENT, which are round trips to the agent's socket; the
 * hook under test only decides when to ask. The connection event is the real emitter's.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';

const loadSaved: Mock = vi.fn(async (): Promise<void> => undefined);
const loadActiveSessions: Mock = vi.fn(async (): Promise<void> => undefined);

vi.mock('@/components/account-saved-list', () => ({
  useSavedAccounts: (): Record<string, unknown> => ({ sessions: [], status: 'ready', load: loadSaved, sync: vi.fn() }),
}));
vi.mock('@/components/useOrphanSessions', () => ({
  useOrphanSessions: (): Record<string, unknown> => ({ sessions: [{ cid: 1n, username: 'mara', server_address: 'tidewater.example' }], answered: true, loadActiveSessions }),
}));

// The agent's readiness and its account list: an agent already reached, holding no other account.
vi.mock('../first-screen-agent', () => ({
  FIRST_SCREEN_AGENT: { reached: (): boolean => true, whenReached: async (): Promise<void> => undefined, accounts: async (): Promise<unknown[]> => [] },
}));

const { useFirstScreenAccounts }: typeof import('../use-first-screen-accounts') = await import('../use-first-screen-accounts');

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('the first screen after the agent comes back', () => {
  it('reads the saved accounts and the live sessions again on every connection', () => {
    renderHook(() => useFirstScreenAccounts());
    expect(loadSaved).toHaveBeenCalledTimes(1);
    // A live session was found, so the bounded startup retry asked nothing.
    expect(loadActiveSessions).toHaveBeenCalledTimes(0);
    act(() => { eventEmitter.emit('on-ws-connection-success'); });
    expect(loadSaved).toHaveBeenCalledTimes(2);
    expect(loadActiveSessions).toHaveBeenCalledTimes(1);
    act(() => { eventEmitter.emit('on-ws-connection-success'); });
    expect(loadSaved).toHaveBeenCalledTimes(3);
    expect(loadActiveSessions).toHaveBeenCalledTimes(2);
  });

  it('says which account has a session, by its name and its server', () => {
    const { result } = renderHook(() => useFirstScreenAccounts());
    expect(result.current.isLive('mara', 'tidewater.example')).toBe(true);
    expect(result.current.isLive('mara', 'other.example')).toBe(false);
    expect(result.current.isLive('ned', 'tidewater.example')).toBe(false);
    expect(result.current.isLive(undefined, undefined)).toBe(false);
  });

  it('stops asking once the screen is gone', () => {
    const { unmount }: { unmount: () => void } = renderHook(() => useFirstScreenAccounts());
    unmount();
    act(() => { eventEmitter.emit('on-ws-connection-success'); });
    expect(loadSaved).toHaveBeenCalledTimes(1);
  });
});
