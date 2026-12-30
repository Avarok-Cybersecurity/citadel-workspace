/**
 * An open refused for want of a path waits up to five seconds before it is asked again. The agent
 * says when the path to the peer changes, so the call need not sit out a wait whose reason is gone.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { PATH_CHANGED_EVENT } from '@/lib/p2p-auto-connect-service/path-changes';
import { openSessionFor } from '../media-session-lifecycle';
import { PATH_PENDING } from '../open-session-retry';
import type { CallManagerInternals } from '../call-manager-internals';
import { NO_CALL_HEALTH } from './no-call-health';
import type { CallState } from '../call-state';

const SELF: bigint = 3n;
const PEER: bigint = 5n;

interface Waiting {
  openSession: Mock;
  opening: Promise<void>;
  cancelled: Mock;
  /** Ends the wait between two asks, as the clock would. */
  elapse: () => void;
}

/** An open that was refused once and now waits; the next ask succeeds. */
async function waiting(): Promise<Waiting> {
  const openSession: Mock = vi.fn().mockRejectedValueOnce(new Error(PATH_PENDING)).mockResolvedValue(undefined);
  const cancelled: Mock = vi.fn();
  let elapse: () => void = () => {};
  const m: CallManagerInternals = {
    selfCid: SELF,
    transport: { openSession, closeSession: vi.fn().mockResolvedValue(undefined) },
    openSessions: new Set<bigint>(),
    health: NO_CALL_HEALTH,
    openingSessions: new Map<bigint, Promise<void>>(),
    now: () => 0,
    schedule: (fn: () => void) => { elapse = fn; return cancelled; },
    getState: (): CallState | null =>
      ({ status: 'connecting', participants: new Map([[PEER, { cid: PEER }]]) }) as unknown as CallState,
    apply: vi.fn(),
  } as unknown as CallManagerInternals;
  const opening: Promise<void> = openSessionFor(m, PEER, null);
  await settled();
  expect(openSession).toHaveBeenCalledTimes(1);
  return { openSession, opening, cancelled, elapse: () => elapse() };
}

const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

function pathChanged(cid: bigint, peerCid: bigint, path: string): void {
  eventEmitter.emit(PATH_CHANGED_EVENT, { cid, peerCid, route: { path, upgrading: false } });
}

describe('an open that waits for a path', () => {
  it('is asked again at once when a path to that peer is found', async () => {
    const call: Waiting = await waiting();
    pathChanged(SELF, PEER, 'turn');
    await call.opening;
    expect(call.openSession).toHaveBeenCalledTimes(2);
    expect(call.cancelled).toHaveBeenCalledTimes(1);
  });

  it('is not hurried by the server relay, another peer or another account', async () => {
    const call: Waiting = await waiting();
    pathChanged(SELF, PEER, 'server_relay');
    pathChanged(SELF, 6n, 'direct');
    pathChanged(4n, PEER, 'direct');
    await settled();
    expect(call.openSession).toHaveBeenCalledTimes(1);
    call.elapse();
    await call.opening;
    expect(call.openSession).toHaveBeenCalledTimes(2);
  });

  it('listens only while it waits', async () => {
    const before: number = eventEmitter.listenerCount(PATH_CHANGED_EVENT);
    const call: Waiting = await waiting();
    expect(eventEmitter.listenerCount(PATH_CHANGED_EVENT)).toBe(before + 1);
    call.elapse();
    await call.opening;
    expect(eventEmitter.listenerCount(PATH_CHANGED_EVENT)).toBe(before);
  });
});
