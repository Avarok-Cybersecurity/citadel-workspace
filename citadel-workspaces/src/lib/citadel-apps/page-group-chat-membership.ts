/** The page's I/O for group-chat-membership.ts: the page's group events, the roster's usernames, the session's apps transport. */
import { eventEmitter } from '@/lib/event-emitter';
import { rosterUsername } from '@/lib/roster-peer-name';
import { setGroupChatMember } from '@/lib/workspace-service/apps-peer-operations';
import { sessionAppsTransport } from './apps-api';
import { followGroupChatMembership, type GroupChatMembershipIo } from './group-chat-membership';

export const pageGroupChatMembership: GroupChatMembershipIo = {
  on: (event, listener) => eventEmitter.on(event, listener),
  usernameOf: rosterUsername,
  send: (groupId: string, username: string, member: boolean) => setGroupChatMember(sessionAppsTransport, groupId, username, member),
};

export const followPageGroupChatMembership = (): (() => void) => followGroupChatMembership(pageGroupChatMembership);
