/** The page's I/O for group-chat-membership.ts: the page's group events, this session, the roster's usernames, the session's apps transport. */
import { eventEmitter } from '@/lib/event-emitter';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { sessionUsername } from '@/lib/group-conversations/session-username';
import { rosterUsername } from '@/lib/roster-peer-name';
import { listInstalls, type AppsResult, type InstallsView } from '@/lib/workspace-service/apps-operations';
import { setGroupChatMember } from '@/lib/workspace-service/apps-peer-operations';
import { sessionAppsTransport } from './apps-api';
import { followGroupChatMembership, installersIn, type GroupChatMembershipIo, type MembershipChange, type MembershipEvent, type Myself } from './group-chat-membership';

export const pageGroupChatMembership: GroupChatMembershipIo = {
  on: (event: MembershipEvent, listener: (change: MembershipChange) => void): (() => void) => eventEmitter.on<MembershipChange>(event, listener),
  me: (): Myself | null => {
    const cid: bigint | null = instanceManager.cid;
    const username: string | undefined = sessionUsername();
    return cid === null || username === undefined ? null : { cid, username };
  },
  usernameOf: rosterUsername,
  installersOf: async (groupId: string): Promise<AppsResult<string[]>> => {
    const r: AppsResult<InstallsView> = await listInstalls(sessionAppsTransport);
    return r.ok ? { ok: true, value: installersIn(r.value.installs, groupId) } : r;
  },
  send: (groupId: string, username: string, member: boolean): Promise<AppsResult<string[]>> => setGroupChatMember(sessionAppsTransport, groupId, username, member),
};

export const followPageGroupChatMembership = (): (() => void) => followGroupChatMembership(pageGroupChatMembership);
