/**
 * A peer group's installs follow who is in the group. The kernel cannot see a peer group, so a
 * `GroupChat` install names its members, and it takes a change only from those it trusts with the
 * whole install (apps_group_chat.rs): so the browser of the member who installed it tells the
 * server who joined or left, and every member's own browser tells it that they themselves left.
 * Nobody else's browser says anything. When the installer leaves, the kernel hands the install
 * to the earliest-joined member left, whose browser takes over. The I/O is injected
 * (page-group-chat-membership.ts binds the page's).
 */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';

export type MembershipEvent = 'group:member-joined' | 'group:member-left';
export interface MembershipChange { groupId: string; memberCid: bigint }
export interface Myself { cid: bigint; username: string }

export interface GroupChatMembershipIo {
  readonly on: (event: MembershipEvent, listener: (change: MembershipChange) => void) => () => void;
  /** Who this browser's session is; null before it is signed in. */
  readonly me: () => Myself | null;
  /** The username the agent knows `cid` by; null when it knows only a handle, which no install could name. */
  readonly usernameOf: (cid: bigint) => string | null;
  /** Who installed each of this group's installs, as the server says now. */
  readonly installersOf: (groupId: string) => Promise<AppsResult<string[]>>;
  readonly send: (groupId: string, username: string, member: boolean) => Promise<AppsResult<string[]>>;
}

/** The installers of `groupId`'s installs among `installs`. Pure. */
export function installersIn(installs: readonly AppInstall[], groupId: string): string[] {
  return installs.filter((i: AppInstall): boolean => typeof i.scope === 'object' && 'GroupChat' in i.scope && i.scope.GroupChat.group_id === groupId)
    .map((i: AppInstall): string => i.installed_by);
}

/** Whether this browser should tell the server of `change`, and of whom; null: not this browser's to say. */
async function whoToTell(io: GroupChatMembershipIo, self: Myself, change: MembershipChange, member: boolean): Promise<string | null> {
  if (!member && change.memberCid === self.cid) return self.username;
  const username: string | null = io.usernameOf(change.memberCid);
  if (username === null) return null;
  const installers: AppsResult<string[]> = await io.installersOf(change.groupId);
  if (!installers.ok) {
    console.error(`[apps] the group's installs were not read, so ${username} ${member ? 'joining' : 'leaving'} was not told`, installers.refusal);
    return null;
  }
  return installers.value.includes(self.username) ? username : null;
}

/** Follow the page's group membership changes until the returned function is called. */
export function followGroupChatMembership(io: GroupChatMembershipIo): () => void {
  const tell = (member: boolean) => (change: MembershipChange): void => {
    const self: Myself | null = io.me();
    if (self === null) return;
    void whoToTell(io, self, change, member).then(async (username: string | null): Promise<void> => {
      if (username === null) return;
      const r: AppsResult<string[]> = await io.send(change.groupId, username, member);
      // Unavailable: no install of this group names this member, which is most groups.
      if (!r.ok && r.refusal !== 'Unavailable') console.error(`[apps] the group's installs could not follow ${username} ${member ? 'joining' : 'leaving'}`, r.refusal);
    }).catch((e: unknown): void => console.error('[apps] telling the server who is in a group failed', e));
  };
  const stops: Array<() => void> = [io.on('group:member-joined', tell(true)), io.on('group:member-left', tell(false))];
  return (): void => { for (const stop of stops) stop(); };
}
