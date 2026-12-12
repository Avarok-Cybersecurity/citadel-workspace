/**
 * Invitations waiting for an answer.
 *
 * `GroupInviteNotification` used to be accepted the moment it arrived. The agent does NOT
 * auto-accept -- it forwards the SDK's `GroupBroadcast::Invitation` as a notification and waits
 * for a `GroupRespondRequest` -- so the choice was the UI's to offer, and it never offered it. Now
 * an invitation is held here until the person answers (respond-to-invite.ts), or until it ends.
 *
 * Persisted per account, like the group list: the server does not re-send an invitation, so one
 * held only in memory would be unanswerable after a reload. The same read-before-write rule as
 * group-persistence applies -- a list that was never read must not be written over one that was.
 *
 * What is over is remembered too, for a while: the agent lists the invitations it believes
 * unanswered each time the app opens, and must not bring back one that ended here.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { notifyEach } from '@/lib/notify-listeners';
import { debugLog } from '@/lib/debug-config';
import type { GroupInvitePayload } from '@/hooks/use-group-state-invite';
import { setInviteAnswer } from './invite-answers';

const STORE: 'keyValue' = 'keyValue';
const MAX_OVER: number = 100;

/** Someone in the group already, as the inviter named them (invite-details.ts). */
export interface InviteMember {
  cid: bigint;
  username: string;
}

export interface PendingInvite extends GroupInvitePayload {
  /** Who is in the group; absent until the inviter's details arrive, if their app sends any. */
  members?: InviteMember[];
  /** The card was put away; the sidebar and the bell still hold the invitation. */
  dismissed?: boolean;
}

let invites: PendingInvite[] = [];
/** Group ids answered or ended, oldest first. */
let over: string[] = [];
let readKey: string | null = null;
const listeners: Set<() => void> = new Set<() => void>();

function account(): string | null {
  const own: bigint | null = instanceManager.cid;
  return own ? own.toString() : null;
}
const inviteKey = (cid: string): string => `group-invites:${cid}`;
const overKey = (cid: string): string => `group-invites-over:${cid}`;

export function getPendingInvites(): PendingInvite[] {
  return invites;
}

export function subscribeToInvites(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

async function persist(): Promise<void> {
  const cid: string | null = account();
  if (!cid || cid !== readKey) return;
  try {
    await dbPut(STORE, inviteKey(cid), invites);
    await dbPut(STORE, overKey(cid), over);
  } catch (error) {
    debugLog('GroupInvites', 'Could not persist pending invitations', error);
  }
}

function update(next: PendingInvite[]): void {
  if (next === invites) return;
  invites = next;
  notifyEach(listeners, 'group-invites');
  void persist();
}

/** A redelivered notification is one invitation: a group already pending is left as it is. */
export function addPendingInvite(invite: PendingInvite): void {
  if (invites.some((pending) => pending.groupId === invite.groupId)) return;
  // Asked again after it was over: a new question.
  over = over.filter((id: string): boolean => id !== invite.groupId);
  update([...invites, invite]);
}

function change(groupId: string, with_: (invite: PendingInvite) => PendingInvite): void {
  if (!invites.some((pending) => pending.groupId === groupId)) return;
  update(invites.map((pending) => (pending.groupId === groupId ? with_(pending) : pending)));
}

/** Puts the card away. The invitation is still there to answer in the sidebar and the bell. */
export function dismissInvite(groupId: string): void {
  change(groupId, (invite: PendingInvite): PendingInvite => ({ ...invite, dismissed: true }));
}

/** What the inviter's app says the group is called and who is in it. */
export function describeInvite(groupId: string, details: { name: string; members: InviteMember[] }): void {
  change(groupId, (invite: PendingInvite): PendingInvite => ({ ...invite, groupName: details.name, members: details.members }));
}

/** Answered, or its group is gone: it goes from every surface, and stays gone. */
export function settleInvite(groupId: string): void {
  setInviteAnswer(groupId, null);
  if (!invites.some((pending) => pending.groupId === groupId)) return;
  over = [...over.filter((id: string): boolean => id !== groupId), groupId].slice(-MAX_OVER);
  update(invites.filter((pending) => pending.groupId !== groupId));
}

export function isInviteOver(groupId: string): boolean {
  return over.includes(groupId);
}

/** Load this account's pending invitations, merged under any that arrived first. */
export async function restorePendingInvites(): Promise<void> {
  const cid: string | null = account();
  if (!cid) return;
  try {
    const stored: PendingInvite[] | undefined = await dbGet<PendingInvite[]>(STORE, inviteKey(cid));
    const storedOver: string[] | undefined = await dbGet<string[]>(STORE, overKey(cid));
    if (cid !== account()) return;
    readKey = cid;
    over = [...new Set([...(Array.isArray(storedOver) ? storedOver : []), ...over])]
      .filter((id: string): boolean => !invites.some((live) => live.groupId === id));
    const missing: PendingInvite[] = (Array.isArray(stored) ? stored : [])
      .filter((s) => !over.includes(s.groupId) && !invites.some((live) => live.groupId === s.groupId));
    if (missing.length > 0) {
      update([...missing, ...invites]);
    } else if (invites.length > 0) {
      void persist();
    }
  } catch (error) {
    debugLog('GroupInvites', 'Could not read pending invitations', error);
  }
}

/** Another account's invitations are not this one's to answer; see resetGroupsForSession. */
export function forgetPendingInvites(): void {
  invites = [];
  over = [];
  readKey = null;
  notifyEach(listeners, 'group-invites');
}
