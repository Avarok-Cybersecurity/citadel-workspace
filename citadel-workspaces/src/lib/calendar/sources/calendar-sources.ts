/**
 * Which calendars a member can see, and the one the Calendar opened on (its context). A calendar
 * source is one place events live: a page, a chat the Calendar was added to, or the member's own
 * events. What reaches the member is decided by the Calendar's installs, by the same scopes the
 * kernel installs at (citadel-workspace-types `InstallScope`): a workspace install reaches every
 * page the member can open, a page install its page, a page-and-below install its subtree, a chat
 * install its chat. Each source gets a colour that is the same however the list is filtered.
 * Pure: the installs, the pages and the chat labels are inputs.
 */
import type { InstallScope } from 'citadel-workspace-client-ts';
import type { ChatPlace } from '@/lib/citadel-apps/chat-scope';

/** Where the Calendar was opened: a page, a chat, or the member's own calendar. */
export type CalendarContext = { kind: 'page'; nodeId: string } | { kind: 'chat'; chat: ChatPlace } | { kind: 'mine' };

export type SourceKind = 'page' | 'mine' | 'group_chat' | 'peer_chat';

/** The colours sources are told apart by, each a Tailwind palette the chips and legend share. */
export const TINTS = ['violet', 'sky', 'emerald', 'amber', 'rose', 'teal', 'orange', 'indigo'] as const;
export type Tint = typeof TINTS[number];

export interface CalendarSource {
  readonly id: string;
  readonly kind: SourceKind;
  readonly label: string;
  readonly tint: Tint;
  /** The page a page source reads; null for any other source. */
  readonly nodeId: string | null;
}

export interface PageInfo {
  readonly id: string;
  readonly name: string;
  readonly parentId: string | null;
}

export interface SourceInput {
  /** The Calendar's installs that reach the member. */
  readonly installs: readonly { readonly scope: InstallScope }[];
  readonly me: string;
  /** The pages the member can open, in the order the sidebar lists them. */
  readonly pages: readonly PageInfo[];
  /** What a chat is called where the member sees it. */
  readonly chatLabel: (chat: ChatPlace) => string;
}

export const MINE_ID: string = 'mine';
export const MINE_LABEL: string = 'My own events';

export function sourceIdOf(context: CalendarContext): string {
  if (context.kind === 'mine') return MINE_ID;
  if (context.kind === 'page') return `page:${context.nodeId}`;
  return context.chat.kind === 'group_chat' ? `group:${context.chat.groupId}` : `peer:${context.chat.peer}`;
}

/** The chat an install of a chat scope is in, as the member sees it; null for any other scope, or a chat they are not in. */
export function chatOfScope(scope: InstallScope, me: string): ChatPlace | null {
  if (typeof scope !== 'object') return null;
  if ('GroupChat' in scope) return scope.GroupChat.members.includes(me) ? { kind: 'group_chat', groupId: scope.GroupChat.group_id, members: scope.GroupChat.members.filter((m: string) => m !== me) } : null;
  if (!('PeerChat' in scope)) return null;
  const others: string[] = scope.PeerChat.members.filter((m: string) => m !== me);
  return others.length === 1 && scope.PeerChat.members.includes(me) ? { kind: 'peer_chat', peer: others[0] as string } : null;
}

function subtree(pages: readonly PageInfo[], root: string): Set<string> {
  const below: Set<string> = new Set([root]);
  let grew: boolean = true;
  while (grew) {
    grew = false;
    for (const p of pages) if (p.parentId !== null && below.has(p.parentId) && !below.has(p.id)) { below.add(p.id); grew = true; }
  }
  return below;
}

/** The pages an install reaches among those the member can open. */
function pagesReached(scope: InstallScope, pages: readonly PageInfo[]): Set<string> {
  if (scope === 'Workspace') return new Set(pages.map((p: PageInfo) => p.id));
  if ('Node' in scope) return new Set(pages.some((p: PageInfo) => p.id === scope.Node) ? [scope.Node] : []);
  if ('NodeTree' in scope) return pages.some((p: PageInfo) => p.id === scope.NodeTree) ? subtree(pages, scope.NodeTree) : new Set();
  return new Set();
}

const tinted = (sources: readonly Omit<CalendarSource, 'tint'>[]): CalendarSource[] =>
  sources.map((s: Omit<CalendarSource, 'tint'>, i: number): CalendarSource => ({ ...s, tint: TINTS[i % TINTS.length] as Tint }));

/**
 * Every source the member can see: their own events first, then each page an install reaches (in
 * the sidebar's order), then each chat the Calendar was added to. A page or chat reached by two
 * installs is one source.
 */
export function accessibleSources(input: SourceInput): CalendarSource[] {
  const reached: Set<string> = new Set();
  const chats: Map<string, ChatPlace> = new Map();
  for (const { scope } of input.installs) {
    for (const id of pagesReached(scope, input.pages)) reached.add(id);
    const chat: ChatPlace | null = chatOfScope(scope, input.me);
    if (chat !== null) chats.set(sourceIdOf({ kind: 'chat', chat }), chat);
  }
  const pages: Omit<CalendarSource, 'tint'>[] = input.pages.filter((p: PageInfo) => reached.has(p.id))
    .map((p: PageInfo) => ({ id: sourceIdOf({ kind: 'page', nodeId: p.id }), kind: 'page', label: p.name, nodeId: p.id }));
  const chatSources: Omit<CalendarSource, 'tint'>[] = [...chats].map(([id, chat]: [string, ChatPlace]) => ({ id, kind: chat.kind, label: input.chatLabel(chat), nodeId: null }));
  return tinted([{ id: MINE_ID, kind: 'mine', label: MINE_LABEL, nodeId: null }, ...pages, ...chatSources]);
}

/**
 * The context's own source among `all`. It is always there, since the Calendar was opened on it
 * (use-calendar-places.ts lists it whatever the installs say). Should that ever not hold, the
 * member's own calendar is shown instead and the id is said: a render must not fail on a lookup.
 */
export function contextSource(context: CalendarContext, all: readonly CalendarSource[]): CalendarSource {
  const id: string = sourceIdOf(context);
  const found: CalendarSource | undefined = all.find((s: CalendarSource) => s.id === id);
  if (found !== undefined) return found;
  console.warn(`[calendar] the Calendar was opened on ${id}, which is not among its sources; showing the member's own calendar`);
  return all.find((s: CalendarSource) => s.id === MINE_ID) ?? { id: MINE_ID, kind: 'mine', label: MINE_LABEL, tint: TINTS[0], nodeId: null };
}
