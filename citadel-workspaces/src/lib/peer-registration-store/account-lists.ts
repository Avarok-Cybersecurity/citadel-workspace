/**
 * The store's two lists, each bound to the key of the account signed in now.
 *
 * Every write to either list goes through `write()` here, and every removal
 * through `drop()`; see read-before-write.ts for why.
 *
 * A write to an account's key writes only that account's entries. Memory is
 * per tab, not per account, so after this tab changes account it still holds
 * the previous account's requests, and writing the whole list filed them under
 * the new account. (With no session the key is the shared legacy one and the
 * list is written as it stands, as before.)
 */
import type { PendingPeerRequest, OutgoingPeerRequest, KVPendingEntry } from './types';
import { pendingKey, outgoingKey, hasLegacyPending, hasLegacyOutgoing, ownPending, ownOutgoing } from './storage-keys';
import {
  loadPendingFromLocalDB,
  persistPendingToLocalDB,
  loadOutgoingFromLocalDB,
  persistOutgoingToLocalDB,
} from './persistence';
import { readBeforeWrite, type ReadBeforeWrite } from './read-before-write';

/** What a list needs from the store that owns it. */
export interface ListHandles<T> {
  kv: Map<string, KVPendingEntry>;
  current: () => T[];
  replace: (next: T[]) => void;
  surfaced: (added: T[]) => Promise<void>;
}

export function pendingList(h: ListHandles<PendingPeerRequest>): ReadBeforeWrite<PendingPeerRequest> {
  return readBeforeWrite<PendingPeerRequest>({
    ...h,
    key: pendingKey,
    load: (onLoaded) => loadPendingFromLocalDB(h.kv, onLoaded),
    write: (list) => persistPendingToLocalDB(hasLegacyPending() ? ownPending(list) : list, h.kv),
    same: (a, b) => a.id === b.id || (a.peer_cid === b.peer_cid && a.cid === b.cid),
  });
}

export function outgoingList(h: ListHandles<OutgoingPeerRequest>): ReadBeforeWrite<OutgoingPeerRequest> {
  return readBeforeWrite<OutgoingPeerRequest>({
    ...h,
    key: outgoingKey,
    load: (onLoaded) => loadOutgoingFromLocalDB(h.kv, onLoaded),
    write: (list) => persistOutgoingToLocalDB(hasLegacyOutgoing() ? ownOutgoing(list) : list, h.kv),
    same: (a, b) => a.id === b.id || (a.toCid === b.toCid && a.fromCid === b.fromCid),
  });
}
