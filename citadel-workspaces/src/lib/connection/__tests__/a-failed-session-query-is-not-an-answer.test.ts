/**
 * `getActiveSessions` is how the app decides whether you are logged in.
 *
 * It returned `[]` on every failure — WebSocket init timeout, a tab that cannot
 * send, a GetSessions response that never came, any throw — and then CACHED
 * that empty list as a valid answer. So one timeout produced "you have no
 * sessions" for the whole cache window, without re-asking, across the seven
 * surfaces that consult it.
 *
 * The worst consequence was not cosmetic. WorkspaceLoader concluded there were
 * no sessions, the loading deadline redirected to /connect, and on the way it
 * called `clearSelectedUser()` — a failed READ destroying the tab's session
 * selection. The user then re-authenticated a session that was still alive,
 * which is the SessionAlreadyActive churn the backend notes warn about.
 */

import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { getActiveSessionsResult } from '../queries';
import { pickSessionToClaim , type SessionChoice } from '@/lib/sessions/pick-session-to-claim';
import type { ActiveSessionsResult } from '@/lib/connection/queries';

interface StateDouble {
  cachedSessions: unknown;
  pendingGetSessions: unknown;
  isCacheValid: () => boolean;
  setCachedSessions: (sessions: unknown) => void;
  setPendingGetSessions: (promise: unknown) => void;
  setPendingRequest: (id: string, handlers: unknown) => void;
  hasPendingRequest: (id: string) => boolean;
  deletePendingRequest: (id: string) => void;
  /** What the module under test wrote, for the assertions to read back. */
  cachedForTest: () => unknown;
}

function stateDouble(): StateDouble {
  let cached: unknown = null;
  let pending: unknown = null;
  return {
    get cachedSessions(): unknown { return cached; },
    isCacheValid: (): boolean => cached !== null,
    setCachedSessions: (s: unknown): void => { cached = s; },
    get pendingGetSessions(): unknown { return pending; },
    setPendingGetSessions: (p: unknown): void => { pending = p; },
    setPendingRequest: vi.fn(),
    hasPendingRequest: (): boolean => false,
    deletePendingRequest: vi.fn(),
    cachedForTest: (): unknown => cached,
  };
}

describe('asking which sessions exist', () => {
  let state: ReturnType<typeof stateDouble>;

  beforeEach(() => { state = stateDouble(); });

  it('reports failure rather than emptiness when the transport has failed, without asking again', async () => {
    const send: Mock = vi.fn();
    const io: Record<string, unknown> = {
      agentTransportFailed: (): boolean => true,
      sendWebSocketMessage: send,
    };

    const result: ActiveSessionsResult = await getActiveSessionsResult(state as never, io as never);

    expect(result.ok).toBe(false);
    expect(result.sessions).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });

  it('reports failure when the queued request is refused, and forgets it', async () => {
    const io: Record<string, unknown> = {
      agentTransportFailed: (): boolean => false,
      sendWebSocketMessage: (): Promise<void> => Promise.reject(new Error('did not open')),
    };

    const result: ActiveSessionsResult = await getActiveSessionsResult(state as never, io as never);

    expect(result.ok).toBe(false);
    expect(state.deletePendingRequest).toHaveBeenCalledTimes(1);
  });

  it('waits while the transport is chosen, and times the answer from when the request went', async () => {
    // A Connect pressed while the in-page agent starts, or through a leader change, used to get
    // "not asked" after 3 s and report a live session as ended.
    vi.useFakeTimers();
    state.hasPendingRequest = (): boolean => true; // unanswered until the answer below
    try {
      let handOver: () => void = (): void => undefined;
      const io: Record<string, unknown> = {
        agentTransportFailed: (): boolean => false,
        sendWebSocketMessage: (): Promise<void> => new Promise<void>((resolve) => { handOver = resolve; }),
      };
      const asked: Promise<ActiveSessionsResult> = getActiveSessionsResult(state as never, io as never);
      await vi.advanceTimersByTimeAsync(60_000); // the transport takes a minute to be chosen
      handOver();
      await vi.advanceTimersByTimeAsync(1_000);
      const call: unknown[] = (state.setPendingRequest as Mock).mock.calls[0];
      (call[1] as { resolve: (v: unknown) => void }).resolve({ sessions: [{ cid: 7n }], signed_out: [] });

      const result: ActiveSessionsResult = await asked;
      expect(result.ok).toBe(true);
      expect(result.sessions).toEqual([{ cid: 7n }]);
    } finally { vi.useRealTimers(); }
  });

  it('leaves no unhandled rejection when the request waits past its budget and is then refused', async () => {
    // A tab running a superseded build never gets a transport, so its request waits; the build
    // before #361 started the answer's clock before sending, and each wait ended in an unhandled
    // "GetSessions request timed out" (the returning visitor's [MAIN REJECTION] lines, R1).
    const unhandled: unknown[] = [];
    const note = (reason: unknown): void => { unhandled.push(reason); };
    process.on('unhandledRejection', note);
    vi.useFakeTimers();
    state.hasPendingRequest = (): boolean => true;
    try {
      let refuse: (error: Error) => void = (): void => undefined;
      const io: Record<string, unknown> = {
        agentTransportFailed: (): boolean => false,
        sendWebSocketMessage: (): Promise<void> => new Promise<void>((_resolve, reject) => { refuse = reject; }),
      };
      const asked: Promise<ActiveSessionsResult> = getActiveSessionsResult(state as never, io as never);
      await vi.advanceTimersByTimeAsync(120_000);
      refuse(new Error('This tab runs a superseded build, so it does not open a connection to the agent. Reload it.'));
      expect((await asked).ok).toBe(false);
      vi.useRealTimers();
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
      expect(unhandled).toEqual([]);
    } finally {
      vi.useRealTimers();
      process.off('unhandledRejection', note);
    }
  });

  it('does not cache a failure', async () => {
    const io: Record<string, unknown> = {
      agentTransportFailed: (): boolean => true,
      sendWebSocketMessage: vi.fn(),
    };

    await getActiveSessionsResult(state as never, io as never);

    // Caching it is what turned one timeout into a logged-out-looking app for
    // the whole cache window, with every later call answering instantly from
    // the failure without re-asking.
    expect(state.cachedForTest()).toBeNull();
  });

  it('caches a real answer, including a genuinely empty one', async () => {
    const io: Record<string, unknown> = {
      agentTransportFailed: (): boolean => false,
      sendWebSocketMessage: vi.fn().mockImplementation(() => {
        // Resolve the pending request the way the response handler would.
        const call: unknown[] = (state.setPendingRequest as Mock).mock.calls[0];
        (call[1] as { resolve: (v: unknown) => void }).resolve({ sessions: [], signed_out: [] });
        return Promise.resolve();
      }),
    };

    const result: ActiveSessionsResult = await getActiveSessionsResult(state as never, io as never);

    expect(result.ok).toBe(true);
    expect(state.cachedForTest()).toEqual({ sessions: [], signedOut: [] });
  });
});

describe('choosing a session to claim', () => {
  const live: never[] = [{ cid: 1n }, { cid: 2n }] as never[];

  it('prefers the session this tab had selected', () => {
    expect(pickSessionToClaim(live, 2n).session).toEqual({ cid: 2n });
  });

  it('reports a stale selection instead of clearing it itself', () => {
    // Returned rather than performed: clearing is a destructive write, and only
    // the caller knows whether the list it is comparing against is real.
    const choice: SessionChoice = pickSessionToClaim(live, 99n);

    expect(choice.staleSelection).toBe(true);
    // Never someone else's session in its place. Measured live: bob's tab, whose
    // session the agent had dropped, offered "alice0924 is open in another browser
    // window — Use it here instead?" because this fell back to the first live one.
    expect(choice.session).toBeUndefined();
  });

  it('never calls a selection stale when there is nothing to compare against', () => {
    // The empty list is what a failed query used to produce.
    expect(pickSessionToClaim([], 99n).staleSelection).toBe(false);
  });

  it('resumes the only live session when nothing is remembered, and picks none among several', () => {
    expect(pickSessionToClaim([{ cid: 5n }] as never, undefined).session).toEqual({ cid: 5n });
    expect(pickSessionToClaim([{ cid: 1n }, { cid: 2n }] as never, undefined).session).toBeUndefined();
  });
});

