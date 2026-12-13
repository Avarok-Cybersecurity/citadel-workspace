/**
 * Where an install puts its app, in the words the store uses: a space (with the spaces below it,
 * or alone), the whole workspace, chosen people, a chat, or just me. A chat is modelled as a small
 * space off the tree: its install is found by the scope naming that chat, and its app shows as
 * one of the chat's tabs, as a space's install shows as one of the space's. "Just me" is the
 * member's own Scratchpad. Pure.
 */
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';
import { scopeIsChat, type ChatPlace } from './chat-scope';

export type Placement =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'space'; readonly nodeId: string; readonly below: boolean }
  | { readonly kind: 'people'; readonly people: readonly string[] }
  | { readonly kind: 'chat'; readonly chat: ChatPlace }
  | { readonly kind: 'me' };

/** A conversation that can hold app tabs: a chat, or the member's own Scratchpad. */
export type ConversationPlace = { readonly kind: 'chat'; readonly chat: ChatPlace } | { readonly kind: 'me' };

/** Where `scope` puts its app, as seen by `me`. A self install of someone else is "people". */
export function placementOf(scope: InstallScope, me: string): Placement {
  if (scope === 'Workspace') return { kind: 'workspace' };
  if ('Node' in scope) return { kind: 'space', nodeId: scope.Node, below: false };
  if ('NodeTree' in scope) return { kind: 'space', nodeId: scope.NodeTree, below: true };
  if ('Users' in scope) return { kind: 'people', people: scope.Users };
  if ('SelfOnly' in scope) return scope.SelfOnly === me ? { kind: 'me' } : { kind: 'people', people: [scope.SelfOnly] };
  if ('GroupChat' in scope) return { kind: 'chat', chat: { kind: 'group_chat', groupId: scope.GroupChat.group_id, members: scope.GroupChat.members } };
  const peer: string | undefined = scope.PeerChat.members.find((m: string): boolean => m !== me);
  return peer === undefined || !scope.PeerChat.members.includes(me) ? { kind: 'people', people: scope.PeerChat.members } : { kind: 'chat', chat: { kind: 'peer_chat', peer } };
}

/** Whether `scope` is an install into exactly this conversation. */
export function scopeIsHere(scope: InstallScope, place: ConversationPlace, me: string): boolean {
  if (place.kind === 'me') return typeof scope === 'object' && 'SelfOnly' in scope && scope.SelfOnly === me;
  return scopeIsChat(scope, place.chat, me);
}

/** The installs made into this conversation, oldest first. */
export function installsIn(installs: readonly AppInstall[], place: ConversationPlace, me: string): AppInstall[] {
  return installs.filter((i: AppInstall): boolean => scopeIsHere(i.scope, place, me))
    .sort((a: AppInstall, b: AppInstall): number => (a.installed_at_ms < b.installed_at_ms ? -1 : a.installed_at_ms > b.installed_at_ms ? 1 : a.id.localeCompare(b.id)));
}

/** The conversation's app tabs: one per app installed into it, in the order they were first installed. */
export function conversationAppIds(installs: readonly AppInstall[], place: ConversationPlace, me: string): string[] {
  return [...new Set(installsIn(installs, place, me).map((i: AppInstall): string => i.app_id))];
}
