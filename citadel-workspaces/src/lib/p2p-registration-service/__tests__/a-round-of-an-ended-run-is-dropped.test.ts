/**
 * A sign-out in the middle of a peer round: the round still answers, with the account that left. It
 * used to mark the contacts as read, so after signing in as somebody else a contact was "not a
 * contact" until the first new round, and with strangers refused their request was declined.
 *
 * One mock: `websocketService`, the process boundary to the local agent. It records the requests, and
 * the tests answer them when they choose. The agent's session list stays unread, which blocks nothing.
 * Controls: drop the `current()` test in checkAndRegisterPeers and the first two cases fail; drop
 * `listed = false` in sessionGone and the third does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Frame = Record<string, { request_id: string; cid: bigint }>;
const h: { sent: Frame[] } = vi.hoisted((): { sent: Frame[] } => ({ sent: [] }));
vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendMessage: vi.fn(async (m: Frame): Promise<void> => { h.sent.push(m); }),
    sendLocalDBGet: vi.fn((): Promise<never> => Promise.reject(new Error('Key not found'))),
    sendLocalDBSet: vi.fn((): Promise<void> => Promise.resolve()),
  },
}));

import { connectionManager } from '@/lib/connection';
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance';
import { p2pRegistrationService as service } from '../index';

const LEFT: bigint = 7n;
const NEXT: bigint = 8n;
const FRIEND_OF_LEFT: bigint = 42n;
const FRIEND_OF_NEXT: bigint = 43n;
const UNREAD: ActiveSessionsResult = { ok: false, sessions: [], signedOut: [] };

/** Waits for the request of `kind` that `cid` has open, and takes it. */
async function asked(kind: 'ListAllPeers' | 'ListRegisteredPeers', cid: bigint): Promise<string> {
  return vi.waitFor((): string => {
    const at: number = h.sent.findIndex((m: Frame): boolean => m[kind]?.cid === cid);
    if (at < 0) throw new Error(`${kind} not asked for ${cid}`);
    return h.sent.splice(at, 1)[0][kind].request_id;
  });
}

function answer(response: Record<string, unknown>): void { eventEmitter.emit('websocket-message', response); }

async function answerAll(cid: bigint): Promise<void> {
  const request_id: string = await asked('ListAllPeers', cid);
  answer({ ListAllPeersResponse: { cid, request_id, peer_information: new Map() } });
}

function answerContacts(cid: bigint, request_id: string, friend: bigint): void {
  answer({ ListRegisteredPeersResponse: { cid, request_id, peers: new Map([[friend, { cid: friend, username: 'ada', online_status: true }]]) } });
}

const updates: { count: number } = { count: 0 };
const counted = (): void => { updates.count += 1; };

beforeEach(() => {
  h.sent = [];
  updates.count = 0;
  eventEmitter.on('p2p:peers-updated', counted);
  vi.spyOn(connectionManager, 'getActiveSessionsResult').mockResolvedValue(UNREAD);
  instanceManager.setCid(LEFT);
});
afterEach(() => {
  service.stop();
  eventEmitter.off('p2p:peers-updated', counted);
  vi.restoreAllMocks();
});

describe('a peer round that outlives its run', () => {
  it('counts for nothing after the service stopped', async () => {
    const started: Promise<void> = service.start();
    await answerAll(LEFT);
    const request: string = await asked('ListRegisteredPeers', LEFT);
    service.stop();
    answerContacts(LEFT, request, FRIEND_OF_LEFT);
    await started;
    expect(service.isContact(FRIEND_OF_LEFT)).toBeNull();
    expect(updates.count).toBe(0);
  });

  it('counts for nothing once somebody else has signed in, whose own round does', async () => {
    const first: Promise<void> = service.start();
    await answerAll(LEFT);
    const request: string = await asked('ListRegisteredPeers', LEFT);
    service.stop();
    instanceManager.setCid(NEXT);
    const second: Promise<void> = service.start();
    answerContacts(LEFT, request, FRIEND_OF_LEFT);
    await first;
    expect(service.isContact(FRIEND_OF_NEXT)).toBeNull();
    expect(service.isPeerRegistered(FRIEND_OF_LEFT)).toBe(false);

    await answerAll(NEXT);
    answerContacts(NEXT, await asked('ListRegisteredPeers', NEXT), FRIEND_OF_NEXT);
    await second;
    expect(service.isContact(FRIEND_OF_NEXT)).toBe(true);
    expect(service.isContact(FRIEND_OF_LEFT)).toBe(false);
    expect(updates.count).toBe(1);
  });

  it('leaves the contacts unread once the agent has lost the session', async () => {
    const started: Promise<void> = service.start();
    await answerAll(LEFT);
    answerContacts(LEFT, await asked('ListRegisteredPeers', LEFT), FRIEND_OF_LEFT);
    await started;
    expect(service.isContact(FRIEND_OF_NEXT)).toBe(false);

    vi.mocked(connectionManager.getActiveSessionsResult).mockResolvedValue({ ok: true, sessions: [], signedOut: [] });
    await service.refreshPeers();
    expect(service.isContact(FRIEND_OF_NEXT)).toBeNull();
  });
});
