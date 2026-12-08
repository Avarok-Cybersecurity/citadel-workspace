/**
 * The calendars the Calendar's home lists, from what the page already knows: the Calendar's installs
 * that reach the member, the pages they can open in the sidebar's order, and how a chat is named.
 * Until the installs are known, only the page or chat the Calendar opened on and the member's own
 * events are listed, since those are certain; once they are, the place it opened on stays listed.
 * The workspace's own page is not a node the sidebar holds, so it is added (withWorkspaceRoot), named
 * after the workspace: a Calendar opened there, or installed for the whole workspace, reaches it.
 */
import { useMemo } from 'react';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { chatScopeOf, type ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { withWorkspaceRoot } from '@/lib/citadel-apps/runtime/nodes-port';
import { accessibleSources, contextSource, type CalendarContext, type CalendarSource, type PageInfo } from '@/lib/calendar/sources/calendar-sources';

export interface PlaceNode {
  readonly id: string;
  readonly name: string;
  readonly parent_id: string | null;
  readonly children: readonly string[];
}

/**
 * Every node from the roots down, each before the pages below it, as the sidebar lists them. A
 * node's parent is the one it is listed under, so a space the workspace's page lists is below it
 * whether its own parent is the workspace or none.
 */
export function pagesInTreeOrder(nodes: Readonly<Record<string, PlaceNode>>): PageInfo[] {
  const out: PageInfo[] = [];
  const seen: Set<string> = new Set();
  const listed: Set<string> = new Set(Object.values(nodes).flatMap((n: PlaceNode) => n.children));
  const visit = (id: string, parentId: string | null): void => {
    const n: PlaceNode | undefined = nodes[id];
    if (n === undefined || seen.has(id)) return;
    seen.add(id);
    out.push({ id: n.id, name: n.name, parentId });
    n.children.forEach((c: string) => visit(c, n.id));
  };
  Object.values(nodes).filter((n: PlaceNode) => (n.parent_id === null || nodes[n.parent_id] === undefined) && !listed.has(n.id)).forEach((n: PlaceNode) => visit(n.id, n.parent_id));
  return out;
}

/** Who else is in a group chat, by name: two chats of the same size still read apart. */
const namesOf = (members: readonly string[]): string =>
  members.length <= 3 ? members.join(', ') : `${members.slice(0, 2).join(', ')} and ${members.length - 2} others`;

export const chatLabel = (chat: ChatPlace): string =>
  chat.kind === 'peer_chat' ? `Chat with ${chat.peer}` : `Group chat with ${namesOf(chat.members)}`;

/** Every calendar the member can see, the one the Calendar opened on, and the tree they are named in. */
export interface CalendarPlaces {
  readonly sources: readonly CalendarSource[];
  readonly context: CalendarSource;
  /** The sidebar's nodes and the workspace's own page. */
  readonly tree: Readonly<Record<string, PlaceNode>>;
}

/** The install the Calendar certainly has where it was opened, whatever else is known. */
function certainAt(context: CalendarContext, me: string): { scope: InstallScope } {
  if (context.kind === 'chat') return { scope: chatScopeOf(context.chat, me) };
  return { scope: context.kind === 'page' ? { Node: context.nodeId } : { SelfOnly: me } };
}

/** `context` must keep its identity while it names the same place (the caller memoises it). */
export function useCalendarPlaces(installs: readonly { scope: InstallScope }[] | null, me: string, context: CalendarContext, nodes: Readonly<Record<string, PlaceNode>>, workspaceName: string): CalendarPlaces {
  const tree: Readonly<Record<string, PlaceNode>> = useMemo(() => withWorkspaceRoot(nodes, workspaceName), [nodes, workspaceName]);
  return useMemo(() => {
    const reaching: readonly { scope: InstallScope }[] = [...(installs ?? []), certainAt(context, me)];
    const sources: CalendarSource[] = accessibleSources({ installs: reaching, me, pages: pagesInTreeOrder(tree), chatLabel });
    return { sources, context: contextSource(context, sources), tree };
  }, [installs, me, context, tree]);
}
