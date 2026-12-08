/**
 * A peer group's installs follow who is in the group. The kernel cannot see a peer group, so a
 * `GroupChat` install names its members; when this browser learns that someone joined or left a
 * group, it tells the kernel (`SetGroupChatMember`), and the kernel takes the word of a member the
 * group's installs already name. Every member's browser says so, so one that is offline, or that
 * cannot name the person, does not leave the change unmade; the kernel changes nothing twice.
 * The I/O is injected (page-group-chat-membership.ts binds the page's).
 */
import type { AppsResult } from '@/lib/workspace-service/apps-operations';

export type MembershipEvent = 'group:member-joined' | 'group:member-left';

export interface GroupChatMembershipIo {
  readonly on: (event: MembershipEvent, listener: (change: { groupId: string; memberCid: bigint }) => void) => () => void;
  /** The username the agent knows `cid` by; null when it knows only a handle, which no install could name. */
  readonly usernameOf: (cid: bigint) => string | null;
  readonly send: (groupId: string, username: string, member: boolean) => Promise<AppsResult<string[]>>;
}

/** Follow the page's group membership changes until the returned function is called. */
export function followGroupChatMembership(io: GroupChatMembershipIo): () => void {
  const tell = (member: boolean) => ({ groupId, memberCid }: { groupId: string; memberCid: bigint }): void => {
    const username: string | null = io.usernameOf(memberCid);
    if (username === null) return;
    io.send(groupId, username, member).then((r: AppsResult<string[]>): void => {
      // Unavailable: no install of this group names this member, which is most groups.
      if (!r.ok && r.refusal !== 'Unavailable') console.error(`[apps] the group's installs could not follow ${username} ${member ? 'joining' : 'leaving'}`, r.refusal);
    }, (e: unknown): void => console.error('[apps] telling the server who is in a group failed', e));
  };
  const stops: Array<() => void> = [io.on('group:member-joined', tell(true)), io.on('group:member-left', tell(false))];
  return (): void => { for (const stop of stops) stop(); };
}
