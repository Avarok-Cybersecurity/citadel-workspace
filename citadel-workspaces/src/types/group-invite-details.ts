/**
 * The wire shape of `P2PCommandType.GroupInviteDetails`: what a group someone has just been invited
 * to is called and who is in it, from the inviter's app to the invitee's
 * (lib/group-conversations/invite-details.ts).
 */

/** The event the message handler emits for every one it receives. */
export const GROUP_INVITE_DETAILS_EVENT: 'group:invite-details' = 'group:invite-details';

export const MAX_INVITE_NAME: number = 200;
export const MAX_INVITE_MEMBERS: number = 50;

export interface GroupInviteDetails {
  readonly group_id: string;
  readonly name: string;
  readonly members: ReadonlyArray<{ readonly cid: bigint; readonly username: string }>;
}

export interface GroupInviteDetailsEvent {
  /** Who sent it. */
  readonly peerCid: bigint;
  readonly payload: GroupInviteDetails;
}

function isMember(value: unknown): value is GroupInviteDetails['members'][number] {
  if (typeof value !== 'object' || value === null) return false;
  const { cid, username }: { cid?: unknown; username?: unknown } = value;
  return (typeof cid === 'bigint' || typeof cid === 'number') && typeof username === 'string' && username.length <= MAX_INVITE_NAME;
}

/** The details in `payload`, or null when they are not what this says they are. CBOR gives a small integer back as a number. */
export function readGroupInviteDetails(payload: unknown): GroupInviteDetails | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { group_id, name, members }: { group_id?: unknown; name?: unknown; members?: unknown } = payload;
  if (typeof group_id !== 'string' || typeof name !== 'string' || name.length > MAX_INVITE_NAME) return null;
  if (!Array.isArray(members) || members.length > MAX_INVITE_MEMBERS || !members.every(isMember)) return null;
  return { group_id, name, members: members.map((m) => ({ cid: BigInt(m.cid), username: m.username })) };
}
