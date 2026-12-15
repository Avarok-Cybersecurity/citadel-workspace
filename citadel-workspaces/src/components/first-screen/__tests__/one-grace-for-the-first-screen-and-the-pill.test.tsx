/**
 * "20s everywhere SSOT" (owner, 2026-12-14): the first screen's card and the agent pill wait the
 * same AGENT_GRACE_MS before saying the agent cannot be reached, and neither keeps a number of its
 * own. The test moves the one constant and both waits must move with it: a side that went back to a
 * literal (the first screen's old 8 s cutoff, say, or a 20_000 in agent-restart.ts) stays where it
 * was and fails here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { installAgentRestartNotice, type AgentLossNotice } from '@/lib/reconnect/agent-restart';
import { PAGE_WINDOW_TIMER } from '@/lib/page-timer';
import { useCardWait, type CardWait } from '../first-screen-wait';

/** Not 20 s, and not any other wait in either module, so only a read of the constant lands on it. */
const MOVED_GRACE_MS: number = 7_300;
vi.mock('@/lib/reconnect/agent-grace', () => ({ AGENT_GRACE_MS: 7_300 }));

beforeEach((): void => { vi.useFakeTimers(); });
afterEach((): void => {
  cleanup();
  vi.useRealTimers();
});

describe('one agent grace', () => {
  it('the agent pill hands over to the dialog at it', () => {
    const handlers: Map<string, (payload: unknown) => void> = new Map();
    let shown: AgentLossNotice = { kind: 'none' };
    installAgentRestartNotice({ on: (event, handler) => handlers.set(event, handler), after: PAGE_WINDOW_TIMER, show: (n) => { shown = n; }, updating: () => false });
    handlers.get('on-ws-connection-success')?.(undefined);
    handlers.get('websocket-disconnected')?.(undefined);
    vi.advanceTimersByTime(MOVED_GRACE_MS - 1);
    expect(shown.kind).toBe('pill');
    vi.advanceTimersByTime(1);
    expect(shown.kind).toBe('escalated');
  });

  it('the first screen\'s card says the agent cannot be reached at it', () => {
    const { result } = renderHook((): CardWait => useCardWait(true));
    act((): void => { vi.advanceTimersByTime(MOVED_GRACE_MS - 1); });
    expect(result.current).toBe('connecting');
    act((): void => { vi.advanceTimersByTime(1); });
    expect(result.current).toBe('unreachable');
  });
});
