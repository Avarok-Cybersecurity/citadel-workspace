/**
 * The store reads its keys at boot, before any account is signed in, and
 * writes them after one is.
 *
 * `initialize()` runs from `ConnectionManager.initialize()`, which runs before
 * login. With no session, `pendingKey()` and `outgoingKey()` are the unscoped
 * legacy keys, so those are the keys boot reads — and the only keys the
 * anti-clobber guard in `local-db-client` ever marks read. Once the account
 * signs in, every write goes to `pending_peer_requests_<cid>` or
 * `outgoing_peer_requests_<cid>`, which nothing ever reads, so every write is
 * refused for the life of the tab:
 *
 *     Refusing to write pending: 'pending_peer_requests_<cid>' was never
 *     successfully read
 *
 * That is in the CI log of every P2P spec. The refusal itself is right; what
 * was missing is the read. These tests drive the real service, persistence and
 * LocalDB client against an in-memory stand-in for the agent's LocalDB — the
 * only thing faked is the socket, which is the I/O boundary.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';

const { im, disk, failingReads, refusedReads, readsAsked, readsAnswered } = vi.hoisted(() => ({
  /** The keys asked for, and those answered either way, in order. */
  readsAsked: [] as string[],
  readsAnswered: [] as string[],
  im: { cid: null as bigint | null },
  /** The agent's LocalDB: key -> stored bytes. */
  disk: new Map<string, Uint8Array>(),
  /** Keys whose reads fail the way a timeout or denied storage does. */
  failingReads: new Set<string>(),
  /** Keys the agent refuses this connection, as it does an account's key before its session is claimed here. */
  refusedReads: new Set<string>(),
}));

vi.mock('@/lib/multi-instance/instance-manager', async (importOriginal: () => Promise<typeof import('@/lib/multi-instance/instance-manager')>) => {
  const { instanceManagerWith } = await import('@/test/instance-manager-double');
  const real: typeof import('@/lib/multi-instance/instance-manager') = await importOriginal();
  return { ...real, instanceManager: instanceManagerWith(real.instanceManager, { get cid(): bigint | null { return im.cid; } }) };
});

vi.mock('../../websocket-service', async () => {
  const { eventEmitter } = await import('@/lib/event-emitter');
  const reply = (message: Record<string, unknown>, readOf?: string): void => {
    setTimeout((): void => {
      if (readOf) readsAnswered.push(readOf);
      eventEmitter.emit('websocket-message', message);
    }, 0);
  };
  return {
    websocketService: {
      sendMessage: (message: Record<string, unknown>): Promise<void> => {
        if ('LocalDBGetKV' in message) {
          const { request_id, key } = message.LocalDBGetKV as { request_id: string; key: string };
          readsAsked.push(key);
          if (refusedReads.has(key)) reply({ LocalDBGetKVFailure: { request_id, message: 'Session unavailable to this connection' } }, key);
          else if (failingReads.has(key)) reply({ LocalDBGetKVFailure: { request_id, message: 'LocalDB request timed out' } }, key);
          else if (!disk.has(key)) reply({ LocalDBGetKVFailure: { request_id, message: 'Key not found' } }, key);
          else reply({ LocalDBGetKVSuccess: { request_id, value: disk.get(key) } }, key);
        } else if ('LocalDBSetKV' in message) {
          const { request_id, key, value } = message.LocalDBSetKV as { request_id: string; key: string; value: Uint8Array };
          disk.set(key, value);
          reply({ LocalDBSetKVSuccess: { request_id } });
        }
        return Promise.resolve();
      },
    },
  };
});

import { peerRegistrationStore } from '../service';
import { eventEmitter } from '@/lib/event-emitter';
import { persistJSON, parsePersistedJSON } from '@/lib/storage-utils';
import { stringToBytes, bytesToString } from '@/lib/utils/encoding-utils';
import type { PendingPeerRequest, OutgoingPeerRequest } from '../types';

function store(key: string, list: unknown[]): void {
  disk.set(key, stringToBytes(persistJSON(list)));
}

function stored<T>(key: string): T[] | undefined {
  const bytes: Uint8Array | undefined = disk.get(key);
  return bytes ? parsePersistedJSON<T[]>(bytesToString(bytes)) : undefined;
}

function pending(id: string, to: bigint, from: bigint): PendingPeerRequest {
  return { id, peer_cid: from, peer_username: `user-${from}`, timestamp: 1, cid: to };
}

describe('a key chosen once the account is known', () => {
  beforeAll(async () => {
    // Boot: no session, so only the legacy keys are read.
    im.cid = null;
    await peerRegistrationStore.initialize();
  });

  beforeEach(() => { failingReads.clear(); refusedReads.clear(); });

  it('is written when an incoming request arrives after sign-in', async () => {
    im.cid = 101n;
    await peerRegistrationStore.handleIncomingRequest({ cid: 101n, peer_cid: 7n, peer_username: 'alice' });
    expect(stored<PendingPeerRequest>('pending_peer_requests_101')?.map((r) => r.peer_cid)).toEqual([7n]);
  });

  it('keeps what was already stored under it rather than writing over it', async () => {
    im.cid = 102n;
    store('pending_peer_requests_102', [pending('earlier', 102n, 5n)]);
    await peerRegistrationStore.handleIncomingRequest({ cid: 102n, peer_cid: 6n, peer_username: 'bob' });
    expect(stored<PendingPeerRequest>('pending_peer_requests_102')?.map((r) => r.peer_cid).sort()).toEqual([5n, 6n]);
    // And the stored request is now known to the store, so it can be shown.
    expect(peerRegistrationStore.hasRequestFromPeer(5n, 102n)).toBe(true);
  });

  it('applies a removal to the stored request, not only the in-memory one', async () => {
    im.cid = 103n;
    store('pending_peer_requests_103', [pending('stale', 103n, 8n)]);
    await peerRegistrationStore.removeRequestByPeerCid(8n);
    expect(stored<PendingPeerRequest>('pending_peer_requests_103')).toEqual([]);
  });

  it('records an outgoing request sent after sign-in', async () => {
    im.cid = 104n;
    await peerRegistrationStore.addOutgoingRequest({
      id: 'out-1', fromCid: 104n, toCid: 9n, peerUsername: 'carol', timestamp: 1, timeLastSent: 1,
    });
    expect(stored<OutgoingPeerRequest>('outgoing_peer_requests_104')?.map((r) => r.toCid)).toEqual([9n]);
  });

  it('is read at sign-in, so a request stored before a reload is shown again', async () => {
    store('pending_peer_requests_106', [pending('from-last-visit', 106n, 14n)]);
    im.cid = 106n;
    eventEmitter.emit('instance:cid-changed', { instanceId: 'test', cid: 106n });
    await vi.waitFor(() => { expect(peerRegistrationStore.hasRequestFromPeer(14n, 106n)).toBe(true); });
  });

  it('is read once its session is claimed here, when the agent refused it before that', async () => {
    store('pending_peer_requests_107', [pending('kept-while-refused', 107n, 15n)]);
    refusedReads.add('pending_peer_requests_107').add('outgoing_peer_requests_107');
    im.cid = 107n;
    eventEmitter.emit('instance:cid-changed', { instanceId: 'test', cid: 107n });
    await new Promise<void>((answered) => { setTimeout(answered, 20); });
    expect(peerRegistrationStore.hasRequestFromPeer(15n, 107n)).toBe(false);

    refusedReads.clear();
    eventEmitter.emit('session:activated', { cid: '107', username: 'user-107', serverAddress: '127.0.0.1:1', activationType: 'claim' });
    await vi.waitFor(() => { expect(peerRegistrationStore.hasRequestFromPeer(15n, 107n)).toBe(true); });
  });

  // The claim can land while the read made at sign-in is still unanswered, and the agent then
  // refuses that read: the lists are read after it.
  it('is read once its session is claimed here, when the read the agent refuses is still unanswered', async () => {
    store('pending_peer_requests_108', [pending('kept-while-unanswered', 108n, 16n)]);
    store('outgoing_peer_requests_108', [{ id: 'out-kept', fromCid: 108n, toCid: 17n, peerUsername: 'frank', timestamp: 1, timeLastSent: 1 }]);
    refusedReads.add('pending_peer_requests_108').add('outgoing_peer_requests_108');
    im.cid = 108n;
    eventEmitter.emit('instance:cid-changed', { instanceId: 'test', cid: 108n });
    await vi.waitFor(() => { expect(readsAsked.filter((key: string): boolean => key.endsWith('_108'))).toHaveLength(2); });
    expect(readsAnswered.filter((key: string): boolean => key.endsWith('_108'))).toEqual([]);

    refusedReads.clear();
    eventEmitter.emit('session:activated', { cid: '108', username: 'user-108', serverAddress: '127.0.0.1:1', activationType: 'claim' });
    await vi.waitFor(() => {
      expect(peerRegistrationStore.hasRequestFromPeer(16n, 108n)).toBe(true);
      expect(peerRegistrationStore.hasOutgoingRequestTo(17n, 108n)).toBe(true);
    });
    // Each list was read once more, and not again after the read that was answered.
    await new Promise<void>((settled) => { setTimeout(settled, 20); });
    expect(readsAsked.filter((key: string): boolean => key.endsWith('_108'))).toHaveLength(4);
  });

  it('is still NOT written when its read fails — the anti-clobber guarantee holds', async () => {
    im.cid = 105n;
    store('pending_peer_requests_105', [pending('precious', 105n, 11n)]);
    failingReads.add('pending_peer_requests_105');
    await peerRegistrationStore.handleIncomingRequest({ cid: 105n, peer_cid: 12n, peer_username: 'dave' });
    expect(stored<PendingPeerRequest>('pending_peer_requests_105')?.map((r) => r.id)).toEqual(['precious']);
    // A failed read is retried by the next write, not latched.
    failingReads.clear();
    await peerRegistrationStore.handleIncomingRequest({ cid: 105n, peer_cid: 13n, peer_username: 'erin' });
    expect(stored<PendingPeerRequest>('pending_peer_requests_105')?.map((r) => r.peer_cid).sort()).toEqual([11n, 12n, 13n]);
  });
});
