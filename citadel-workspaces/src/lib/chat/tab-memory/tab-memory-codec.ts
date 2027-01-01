/**
 * The tab memory as it is kept: a plain object IndexedDB stores by structured clone (no JSON, so
 * nothing about a bigint can go wrong), versioned so a later layout is refused, not misread.
 *
 *   { store_version, chats: [{ key, node, tabs: [{ id, title }], active, at, hidden: [key] }] }
 *
 * `hidden` came later, inside the same version: a record written before it has none, which is
 * exactly "nothing hidden", so it is read as that and not refused.
 */
import type { ChatTabsEntry, KeptTab, TabMemory } from './tab-memory-rules';

export const TAB_MEMORY_VERSION: number = 1;

export interface KeptTabMemory {
  readonly store_version: number;
  readonly chats: readonly {
    readonly key: string;
    readonly node: string | null;
    readonly tabs: readonly { readonly id: string; readonly title: string }[];
    readonly active: string | null;
    readonly at: number;
    readonly hidden: readonly string[];
  }[];
}

const SHAPE: string = 'the open tabs kept on this device are not in the shape this client writes';

const fields = (value: unknown): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(SHAPE);
  return value as Record<string, unknown>;
};

function readTab(raw: unknown): KeptTab {
  const t: Record<string, unknown> = fields(raw);
  if (typeof t.id !== 'string' || t.id === '' || typeof t.title !== 'string') throw new Error(SHAPE);
  return { id: t.id, title: t.title };
}

function readHidden(raw: unknown): string[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || !raw.every((id: unknown): boolean => typeof id === 'string' && id !== '')) throw new Error(SHAPE);
  return raw as string[];
}

function readEntry(raw: unknown): ChatTabsEntry {
  const c: Record<string, unknown> = fields(raw);
  const { key, node, tabs, active, at } = c;
  if (typeof key !== 'string' || key === '' || !(node === null || typeof node === 'string')) throw new Error(SHAPE);
  if (!Array.isArray(tabs) || !(active === null || typeof active === 'string') || typeof at !== 'number' || !Number.isFinite(at)) throw new Error(SHAPE);
  return { key, node, state: { tabs: tabs.map(readTab), active, hidden: readHidden(c.hidden) }, at };
}

/** Nothing kept reads as no tabs; anything else must be this layout, or it is an error. */
export function readTabMemory(value: unknown): TabMemory {
  if (value === undefined || value === null) return { chats: [] };
  const v: Record<string, unknown> = fields(value);
  if (v.store_version !== TAB_MEMORY_VERSION) {
    throw new Error(`the open tabs kept on this device were written in another layout (store version ${String(v.store_version)}; this client reads ${TAB_MEMORY_VERSION})`);
  }
  if (!Array.isArray(v.chats)) throw new Error(SHAPE);
  return { chats: v.chats.map(readEntry) };
}

export function keptTabMemory(memory: TabMemory): KeptTabMemory {
  return {
    store_version: TAB_MEMORY_VERSION,
    chats: memory.chats.map((c: ChatTabsEntry) => ({
      key: c.key, node: c.node, at: c.at, active: c.state.active, hidden: [...c.state.hidden],
      tabs: c.state.tabs.map((t: KeptTab) => ({ id: t.id, title: t.title })),
    })),
  };
}
