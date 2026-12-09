/**
 * An install into a chat: a peer group chat (`GroupChat`) or a direct chat between two members
 * (`PeerChat`). The kernel cannot see a peer chat, so who it reaches is the members the scope
 * names, as `Users` does; `namedMembers` mirrors `InstallScope::named_members` in
 * citadel-workspace-types, and `chatScopeOf` builds the scope a chat's page installs at.
 */
import type { InstallScope, ScopeKind } from 'citadel-workspace-client-ts';

/** Where a chat is: a peer group by its id, or a direct chat with one other member. */
export type ChatPlace =
  | { kind: 'group_chat'; groupId: string; members: readonly string[] }
  | { kind: 'peer_chat'; peer: string };

/** The members a scope names outright; empty for a scope that reaches people through a page. */
export function namedMembers(scope: InstallScope): readonly string[] {
  if (scope === 'Workspace' || 'Node' in scope || 'NodeTree' in scope) return [];
  if ('Users' in scope) return scope.Users;
  if ('SelfOnly' in scope) return [scope.SelfOnly];
  if ('GroupChat' in scope) return scope.GroupChat.members;
  return scope.PeerChat.members;
}

export const isChatScope = (scope: InstallScope): boolean => typeof scope === 'object' && ('GroupChat' in scope || 'PeerChat' in scope);

/** The scope `me` installs at from `chat`; the installer is always among its members. */
export function chatScopeOf(chat: ChatPlace, me: string): InstallScope {
  if (chat.kind === 'peer_chat') return { PeerChat: { members: [me, chat.peer] } };
  return { GroupChat: { group_id: chat.groupId, members: [...new Set([me, ...chat.members])] } };
}

/** Whether `scope` is the install of exactly this chat. */
export function scopeIsChat(scope: InstallScope, chat: ChatPlace, me: string): boolean {
  if (typeof scope !== 'object') return false;
  if (chat.kind === 'group_chat') return 'GroupChat' in scope && scope.GroupChat.group_id === chat.groupId;
  if (!('PeerChat' in scope)) return false;
  const m: readonly string[] = scope.PeerChat.members;
  return m.length === 2 && m.includes(me) && m.includes(chat.peer) && me !== chat.peer;
}

/** The manifest's name for a scope's kind, as `InstallScope::kind` says it. */
export function scopeKindOf(scope: InstallScope): ScopeKind {
  if (scope === 'Workspace') return 'workspace';
  if ('Node' in scope) return 'node';
  if ('NodeTree' in scope) return 'node_tree';
  if ('Users' in scope) return 'users';
  if ('SelfOnly' in scope) return 'self';
  return 'GroupChat' in scope ? 'group_chat' : 'peer_chat';
}
