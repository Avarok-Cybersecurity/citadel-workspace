/**
 * The calendars the Calendar's home lists, from what the page already knows: the Calendar's installs
 * that reach the member, the pages they can open in the sidebar's order, and how a chat is named.
 * Until the installs are known, only the page or chat the Calendar opened on and the member's own
 * events are listed, since those are certain.
 */
import { useMemo } from 'react';
import type { InstallScope } from 'citadel-workspace-client-ts';
import { chatScopeOf, type ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { accessibleSources, contextSource, type CalendarContext, type CalendarSource, type PageInfo } from '@/lib/calendar/sources/calendar-sources';

export interface PlaceNode {
  readonly id: string;
  readonly name: string;
  readonly parent_id: string | null;
  readonly children: readonly string[];
}

/** Every node from the roots down, each before the pages below it, as the sidebar lists them. */
export function pagesInTreeOrder(nodes: Readonly<Record<string, PlaceNode>>): PageInfo[] {
  const out: PageInfo[] = [];
  const seen: Set<string> = new Set();
  const visit = (id: string): void => {
    const n: PlaceNode | undefined = nodes[id];
    if (n === undefined || seen.has(id)) return;
    seen.add(id);
    out.push({ id: n.id, name: n.name, parentId: n.parent_id });
    n.children.forEach(visit);
  };
  Object.values(nodes).filter((n: PlaceNode) => n.parent_id === null || nodes[n.parent_id] === undefined).forEach((n: PlaceNode) => visit(n.id));
  return out;
}

/** Who else is in a group chat, by name: two chats of the same size still read apart. */
const namesOf = (members: readonly string[]): string =>
  members.length <= 3 ? members.join(', ') : `${members.slice(0, 2).join(', ')} and ${members.length - 2} others`;

export const chatLabel = (chat: ChatPlace): string =>
  chat.kind === 'peer_chat' ? `Chat with ${chat.peer}` : `Group chat with ${namesOf(chat.members)}`;

/** Every calendar the member can see, and the one the Calendar opened on. */
export interface CalendarPlaces {
  readonly sources: readonly CalendarSource[];
  readonly context: CalendarSource;
}

/** The install the Calendar certainly has where it was opened, before the rest are known. */
function certainAt(context: CalendarContext, me: string): { scope: InstallScope } {
  if (context.kind === 'chat') return { scope: chatScopeOf(context.chat, me) };
  return { scope: context.kind === 'page' ? { Node: context.nodeId } : { SelfOnly: me } };
}

/** `context` must keep its identity while it names the same place (the caller memoises it). */
export function useCalendarPlaces(installs: readonly { scope: InstallScope }[] | null, me: string, context: CalendarContext, nodes: Readonly<Record<string, PlaceNode>>): CalendarPlaces {
  return useMemo(() => {
    const reaching: readonly { scope: InstallScope }[] = installs ?? [certainAt(context, me)];
    const sources: CalendarSource[] = accessibleSources({ installs: reaching, me, pages: pagesInTreeOrder(nodes), chatLabel });
    return { sources, context: contextSource(context, sources) };
  }, [installs, me, context, nodes]);
}
