/**
 * What each session has yet to be shown about its lost contacts: removals the agent reported
 * (`ContactsRemovedNotification`) and dials that found the pair gone ("Registration missing").
 * Kept here, not in a component, so a notice that arrives before the dialog mounts, or while
 * another account's tab is in front, still reaches its own session.
 */
import { isRegistrationMissing, readContactsRemoved, type ContactsRemoved, type RemovedContactNotice } from './read';

export const CONTACTS_REMOVED_EVENT: 'contacts:removed-changed' = 'contacts:removed-changed';

export interface Bus {
  on(event: string, handler: (message: unknown) => void): void;
  emit(event: string, payload?: unknown): void;
}

const pending: Map<bigint, Map<bigint, RemovedContactNotice>> = new Map<bigint, Map<bigint, RemovedContactNotice>>();

/** Records `removed` for its session; a later notice for the same contact replaces the earlier. */
export function recordRemoved(removed: ContactsRemoved): void {
  const forSession: Map<bigint, RemovedContactNotice> = pending.get(removed.cid) ?? new Map<bigint, RemovedContactNotice>();
  for (const contact of removed.removed) forSession.set(contact.peerCid, contact);
  pending.set(removed.cid, forSession);
}

/** A dial of `cid` found its pair with `peerCid` gone: told as a removal whose reason is unknown. */
export function recordRegistrationMissing(cid: bigint, peerCid: bigint, peerUsername: string | null): void {
  if (pending.get(cid)?.has(peerCid) === true) return;
  recordRemoved({ cid, removed: [{ peerCid, peerUsername, reason: 'Unknown' }] });
}

export function pendingFor(cid: bigint): RemovedContactNotice[] {
  return [...(pending.get(cid)?.values() ?? [])];
}

/** The person has seen them. */
export function dismiss(cid: bigint): void {
  pending.delete(cid);
}

let installed: boolean = false;

/** Listens for the agent's removals, on this tab's socket and, in a follower, the leader's. */
export function installContactsRemoved(bus: Bus, isLeader: () => boolean, wireEvent: string): void {
  if (installed) return;
  installed = true;
  const apply = (message: unknown): void => {
    const removed: ContactsRemoved | null = readContactsRemoved(message);
    if (removed === null) return;
    recordRemoved(removed);
    bus.emit(CONTACTS_REMOVED_EVENT, removed.cid);
  };
  bus.on('websocket-message', apply);
  bus.on(wireEvent, (message: unknown): void => { if (isLeader()) apply(message); });
}

/**
 * A dial of `cid` failed with `error`: when the pair is gone from the server's list too, the
 * session is told (dialling again cannot help, a new request can) and `true` says to stop.
 */
export function registrationGone(bus: Bus, cid: bigint, peerCid: bigint, error: string): boolean {
  if (!isRegistrationMissing(error)) return false;
  recordRegistrationMissing(cid, peerCid, null);
  bus.emit(CONTACTS_REMOVED_EVENT, cid);
  return true;
}
