/**
 * What the agent says when contacts go, read off the wire (pure).
 *
 * `ContactsRemovedNotification`: the agent's peer sync removed contacts the server no longer
 * lists, and names who removed each where the server kept that (agent kernel/peer_sync).
 * A dial that finds the pair gone even from the server's list fails with the agent's
 * "Registration missing with peer <cid>" (agent requests/peer/pair_heal.rs).
 */
import type { ContactRemovedBy, ResponseType } from 'citadel-workspace-client-ts';

export const CONTACTS_REMOVED_NOTIFICATION = 'ContactsRemovedNotification' as const satisfies ResponseType;

/** The agent's dial failure when the pair is gone from the server too (pair_heal.rs). */
export const REGISTRATION_MISSING: string = 'Registration missing with peer';

export type RemovalReason = ContactRemovedBy | 'Unknown';

export interface RemovedContactNotice {
  readonly peerCid: bigint;
  readonly peerUsername: string | null;
  readonly reason: RemovalReason;
}

export interface ContactsRemoved {
  readonly cid: bigint;
  readonly removed: readonly RemovedContactNotice[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reasonOf(value: unknown): RemovalReason {
  return value === 'ThisAccount' || value === 'Peer' ? value : 'Unknown';
}

function contactOf(value: unknown): RemovedContactNotice | null {
  if (!isRecord(value) || typeof value.peer_cid !== 'bigint') return null;
  // serde-wasm-bindgen hands a Rust None to JavaScript as undefined, not null.
  const name: unknown = value.peer_username ?? null;
  return {
    peerCid: value.peer_cid,
    peerUsername: typeof name === 'string' && name !== '' ? name : null,
    reason: reasonOf(value.ended_by ?? null),
  };
}

/** The removal a wire message carries; null for anything else, including a malformed one. */
export function readContactsRemoved(message: unknown): ContactsRemoved | null {
  const unwrapped: unknown = isRecord(message) && isRecord(message.Response) ? message.Response : message;
  if (!isRecord(unwrapped)) return null;
  const body: unknown = unwrapped[CONTACTS_REMOVED_NOTIFICATION];
  if (!isRecord(body) || typeof body.cid !== 'bigint' || !Array.isArray(body.removed)) return null;
  const removed: RemovedContactNotice[] = body.removed
    .map(contactOf)
    .filter((contact: RemovedContactNotice | null): contact is RemovedContactNotice => contact !== null);
  return removed.length === 0 ? null : { cid: body.cid, removed };
}

/** Whether a dial failed because the pair is gone from the server's list too. */
export function isRegistrationMissing(error: string): boolean {
  return error.includes(REGISTRATION_MISSING);
}

/** What the person is told about one removed contact. */
export function removalSentence(contact: RemovedContactNotice): string {
  const name: string = contact.peerUsername ?? 'A contact';
  switch (contact.reason) {
    case 'Peer': return `${name} removed you as a contact.`;
    case 'ThisAccount': return `${name} was removed from your contacts on one of your devices.`;
    case 'Unknown': return `${name} is no longer one of your contacts.`;
  }
}
