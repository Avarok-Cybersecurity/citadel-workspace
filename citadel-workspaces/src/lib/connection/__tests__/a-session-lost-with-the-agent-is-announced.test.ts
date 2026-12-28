/**
 * The agent keeps sessions in memory, so when it restarts they are gone. The
 * tab reconnected its socket and went on showing the workspace as if nothing
 * had happened, while every request for the session was refused.
 *
 * After the leader's socket comes back from a loss -- in the leader and in every
 * follower, which is usually the tab on screen -- the tab now asks the agent for
 * its sessions and, if its own is not among them, says so.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { watchForSessionLostWithAgent, type SessionLostDeps } from '../sessions-lost-with-agent';
import type { ActiveSessionsResult } from '../queries';
import type { SessionInformation, SignedOutSession } from 'citadel-workspace-client-ts';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';

type Handler = (state: AgentSocketState) => void;

interface Harness { deps: SessionLostDeps; fire: (event: 'down' | 'up') => Promise<void>; refuse: (cid: bigint) => Promise<void>; notify: Mock; back: Mock; here: (cid: bigint) => void; ownKey: Mock; asked: () => number }

function harness(opts: { currentCid: bigint | null; signsOut?: true; sessions: ActiveSessionsResult; later?: ActiveSessionsResult[]; inPage?: true; returned?: Promise<void>; firstScreen?: true }): Harness {
  const handlers: Handler[] = [];
  const refused: Array<(cid: bigint) => void> = [];
  const here: Array<(cid: bigint) => void> = [];
  const notify: Mock = vi.fn();
  const back: Mock = vi.fn();
  const ownKey: Mock = vi.fn(async (): Promise<void> => undefined);
  let asked: number = 0;
  const deps: SessionLostDeps = {
    onAgentSocket: (handler: Handler) => {
      handlers.push(handler);
      return () => undefined;
    },
    onSessionRefused: (handler: (cid: bigint) => void) => {
      refused.push(handler);
      return () => undefined;
    },
    onSessionHere: (handler: (cid: bigint) => void): (() => void) => {
      here.push(handler);
      return () => undefined;
    },
    currentCid: async () => opts.currentCid,
    activeSessions: async () => { asked += 1; return asked === 1 ? opts.sessions : opts.later?.[asked - 2] ?? opts.sessions; },
    wait: async () => { if (opts.signsOut) opts.currentCid = null; },
    comesBack: () => opts.inPage === true,
    // Test policy: four attempts are enough to tell a retry from a give-up.
    comeBackRetry: { maxAttempts: 4, baseDelayMs: 250, maxDelayMs: 4000 },
    keptSessionsReturned: () => opts.returned ?? Promise.resolve(),
    returnWithOwnKey: ownKey,
    notifySessionLost: notify,
    sessionIsBack: back,
    onFirstScreen: () => opts.firstScreen === true,
  };
  const fire = async (event: 'down' | 'up'): Promise<void> => {
    for (const h of handlers) h({ up: event === 'up' });
    // The check runs detached from the emit, as it does under the real emitter.
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  };
  const refuse = async (cid: bigint): Promise<void> => {
    for (const h of refused) h(cid);
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  };
  return { deps, fire, refuse, notify, back, here: (cid: bigint): void => { for (const h of here) h(cid); }, ownKey, asked: () => asked };
}

const session: (cid: bigint) => SessionInformation = (cid: bigint): SessionInformation => ({ cid } as unknown as SessionInformation);

describe('a session lost with the agent', () => {
  it('is announced after the socket comes back without it', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [session(9n)], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it('is not asked about while the installed agent is getting the browser’s kept sessions back, nor announced once it has', async () => {
    let returned: () => void = (): void => undefined;
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [session(7n)], signedOut: [] }, returned: new Promise<void>((r) => { returned = r; }) });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.asked()).toBe(0);
    returned();
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    expect(h.asked()).toBe(1);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('is still announced for a session that could not be signed in again, once the giving back settled', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [{ cid: 7n } as SignedOutSession] }, returned: Promise.resolve() });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  // The first screen's cards say each account's state, with its way back in: a toast said it twice.
  it('is not toasted on the first screen, after a restart or a refusal', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [] }, firstScreen: true });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    await h.refuse(7n);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('is taken back once this browser has the session again, as after a hand-over', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    h.here(7n);
    await h.fire('down');
    await h.fire('up');
    h.here(9n);
    expect(h.back).not.toHaveBeenCalled();
    h.here(7n);
    h.here(7n);
    expect(h.back).toHaveBeenCalledTimes(1);
  });

  it('is not announced when the session survived', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [session(7n)], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('is not announced on the first connection, or when the answer was a failure', async () => {
    const first: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(first.deps, 0);
    await first.fire('up');
    expect(first.notify).not.toHaveBeenCalled();

    // A failed query is not "you have no sessions" (queries.ts).
    const failed: Harness = harness({ currentCid: 7n, sessions: { ok: false, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(failed.deps, 0);
    await failed.fire('down');
    await failed.fire('up');
    expect(failed.notify).not.toHaveBeenCalled();
  });

  it('is not announced for a tab that was not signed in', async () => {
    const h: Harness = harness({ currentCid: null, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.notify).not.toHaveBeenCalled();
  });

  // The in-page agent signs its kept sessions in again after it starts, and nobody is told when.
  it('is not announced while the in-page agent may still sign it in', async () => {
    const none: ActiveSessionsResult = { ok: true, sessions: [], signedOut: [] };
    const h: Harness = harness({ currentCid: 7n, inPage: true, sessions: none, later: [none, { ok: true, sessions: [session(7n)], signedOut: [] }] });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.fire('down');
    await h.fire('up');
    expect(h.asked()).toBe(3);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it('is announced when the in-page agent never signs it in, or says the server signed it out', async () => {
    const never: Harness = harness({ currentCid: 7n, inPage: true, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(never.deps, 0);
    await never.fire('down');
    await never.fire('up');
    expect(never.asked()).toBe(4);
    // A device with a key of its own had its one try with it meanwhile.
    expect(never.ownKey.mock.calls).toEqual([[7n]]);
    expect(never.notify).toHaveBeenCalledTimes(1);

    const out: Harness = harness({ currentCid: 7n, inPage: true, sessions: { ok: true, sessions: [], signedOut: [{ cid: 7n, username: 'alice', reason: 'refused' }] } });
    watchForSessionLostWithAgent(out.deps, 0);
    await out.fire('down');
    await out.fire('up');
    expect(out.asked()).toBe(1);
    expect(out.ownKey).not.toHaveBeenCalled();
    expect(out.notify).toHaveBeenCalledTimes(1);
  });

  // A request refused for want of its session says nothing by itself: the agent may still be signing it in.
  it('is announced once when requests are refused for it and the agent does not hold it', async () => {
    const h: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    for (const refusal of [1, 2, 3]) { void refusal; await h.refuse(7n); }
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.asked()).toBe(1);
  });

  it('is not announced, nor signed in again, when the request was refused because the person signed out', async () => {
    const h: Harness = harness({ currentCid: 7n, signsOut: true, inPage: true, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(h.deps, 0);
    await h.refuse(7n);
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.ownKey).not.toHaveBeenCalled();
  });

  it('is not announced for a refusal the agent has since made good, or one for an account this tab does not show', async () => {
    const back: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [session(7n)], signedOut: [] } });
    watchForSessionLostWithAgent(back.deps, 0);
    await back.refuse(7n);
    expect(back.notify).not.toHaveBeenCalled();

    const other: Harness = harness({ currentCid: 7n, sessions: { ok: true, sessions: [], signedOut: [] } });
    watchForSessionLostWithAgent(other.deps, 0);
    await other.refuse(9n);
    expect(other.asked()).toBe(0);
    expect(other.notify).not.toHaveBeenCalled();
  });
});
