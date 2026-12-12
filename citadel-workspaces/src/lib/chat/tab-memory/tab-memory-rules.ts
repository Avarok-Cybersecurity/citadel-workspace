/**
 * Which tabs a person left open in a conversation, in which order, and which one was in front:
 * the rules, with no I/O. The store (tab-memory-store.ts) keeps what they return.
 *
 * A conversation's Messages tab is always there and always first, so it is not kept: what is kept
 * is the document tabs after it and the active tab (null for Messages). A node's pane keeps only
 * its active tab (its list and order are the node's settings, on the server), so `tabs` is empty.
 *
 * Changes, not lists, are what a window writes: each is applied to what is stored at that moment,
 * under a lock, so two windows changing the same conversation never lose each other's tabs or
 * duplicate one; the last change to arrive decides the order and the active tab.
 *
 * Only what reopens a tab is kept (the document's id and the title its tab showed), never content.
 */

/** A document tab: its id reopens it; the title labels the tab until the document says its own. */
export interface KeptTab {
  readonly id: string;
  readonly title: string;
}

export interface TabState {
  readonly tabs: readonly KeptTab[];
  /** The tab in front: a document's id (or a node pane's tab key); null for Messages / the page. */
  readonly active: string | null;
}

export type TabChange =
  | { readonly kind: 'open'; readonly tab: KeptTab }
  | { readonly kind: 'close'; readonly id: string }
  | { readonly kind: 'move'; readonly id: string; readonly to: number }
  | { readonly kind: 'activate'; readonly id: string | null }
  /** The document was renamed (by anyone it is shared with): its tab's label follows. */
  | { readonly kind: 'retitle'; readonly id: string; readonly title: string };

/** One conversation's entry: `node` is the space it belongs to (null for a direct chat), so a deleted space takes it. */
export interface ChatTabsEntry {
  readonly key: string;
  readonly node: string | null;
  readonly state: TabState;
  /** Wall-clock ms of the last change: the oldest entry goes first once there are too many. */
  readonly at: number;
}

export interface TabMemory {
  /** Most recently changed first. */
  readonly chats: readonly ChatTabsEntry[];
}

/** Document tabs kept per conversation: opening one more drops the leftmost that is not in front. */
export const MAX_TABS_PER_CHAT: number = 12;
/** Conversations kept per account: the least recently changed goes first. */
export const MAX_CHATS: number = 200;

export const NO_TABS: TabState = { tabs: [], active: null };
export const EMPTY_MEMORY: TabMemory = { chats: [] };

const withoutId = (tabs: readonly KeptTab[], id: string): KeptTab[] => tabs.filter((t: KeptTab): boolean => t.id !== id);

function capped(tabs: readonly KeptTab[], keep: string): KeptTab[] {
  const kept: KeptTab[] = [...tabs];
  while (kept.length > MAX_TABS_PER_CHAT) {
    const drop: number = kept.findIndex((t: KeptTab): boolean => t.id !== keep);
    kept.splice(drop, 1);
  }
  return kept;
}

export function applyChange(state: TabState, change: TabChange): TabState {
  switch (change.kind) {
    case 'open': {
      const present: boolean = state.tabs.some((t: KeptTab): boolean => t.id === change.tab.id);
      const tabs: readonly KeptTab[] = present ? state.tabs : capped([...state.tabs, change.tab], change.tab.id);
      return { tabs, active: change.tab.id };
    }
    case 'close':
      return { tabs: withoutId(state.tabs, change.id), active: state.active === change.id ? null : state.active };
    case 'move': {
      const moving: KeptTab | undefined = state.tabs.find((t: KeptTab): boolean => t.id === change.id);
      if (moving === undefined) return state;
      const rest: KeptTab[] = withoutId(state.tabs, change.id);
      const at: number = Math.max(0, Math.min(rest.length, Math.trunc(change.to)));
      return { tabs: [...rest.slice(0, at), moving, ...rest.slice(at)], active: state.active };
    }
    case 'activate':
      return { tabs: state.tabs, active: change.id };
    case 'retitle':
      return { tabs: state.tabs.map((t: KeptTab): KeptTab => (t.id === change.id ? { id: t.id, title: change.title } : t)), active: state.active };
  }
}

/** A document tab can be in front only while it is open; a pane (no tabs kept) keeps any key. */
function coherent(state: TabState, pane: boolean): TabState {
  if (pane || state.active === null || state.tabs.some((t: KeptTab): boolean => t.id === state.active)) return state;
  return { tabs: state.tabs, active: null };
}

export function stateOf(memory: TabMemory, key: string): TabState {
  return memory.chats.find((c: ChatTabsEntry): boolean => c.key === key)?.state ?? NO_TABS;
}

/** The memory after `change` in conversation `key`: that entry first, the oldest past MAX_CHATS dropped. */
export function noteChange(memory: TabMemory, where: { readonly key: string; readonly node: string | null; readonly pane: boolean }, change: TabChange, now: number): TabMemory {
  const state: TabState = coherent(applyChange(stateOf(memory, where.key), change), where.pane);
  const others: ChatTabsEntry[] = memory.chats.filter((c: ChatTabsEntry): boolean => c.key !== where.key);
  const empty: boolean = state.tabs.length === 0 && state.active === null;
  const chats: ChatTabsEntry[] = empty ? others : [{ key: where.key, node: where.node, state, at: now }, ...others];
  return { chats: [...chats].sort((a: ChatTabsEntry, b: ChatTabsEntry): number => b.at - a.at).slice(0, MAX_CHATS) };
}

/** The memory without the conversations `gone` names (a deleted space, an ended group). */
export function forgetWhere(memory: TabMemory, gone: (entry: ChatTabsEntry) => boolean): TabMemory {
  return { chats: memory.chats.filter((c: ChatTabsEntry): boolean => !gone(c)) };
}

/** What to show on return: only the tabs that can still open; the active one only if it is among them. */
export function restoredState(state: TabState, opens: (tab: KeptTab) => boolean): TabState {
  const tabs: KeptTab[] = state.tabs.filter(opens);
  const active: string | null = state.active !== null && tabs.some((t: KeptTab): boolean => t.id === state.active) ? state.active : null;
  return { tabs, active };
}
