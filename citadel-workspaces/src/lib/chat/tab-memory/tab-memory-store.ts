/**
 * Where an account's open chat tabs are kept on this device: one record per account, read and
 * changed through the device-record seam (lib/document-replica-cache.ts) that keeps the account's
 * other local state, so it is sealed when the account's records are, and signing out removes it
 * with them. It never leaves the device: nothing here talks to the agent, a server or a peer.
 *
 * Each change is applied to the record as it stands, under a lock named for it, so two windows of
 * this browser take turns and neither overwrites the other's tabs (tab-memory-rules.ts).
 */
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import { conversationKeyOf, type ChatPlace } from '@/lib/chat/recent/chat-place';
import { forgetWhere, noteChange, stateOf, type ChatTabsEntry, type TabChange, type TabMemory, type TabState } from './tab-memory-rules';
import { keptTabMemory, readTabMemory } from './tab-memory-codec';

/** One conversation's (or one node pane's) tabs, for one account. */
export interface TabMemoryPort {
  /** Which conversation: a port for the same one, rebuilt, has the same key. */
  readonly key: string;
  load(): Promise<TabState>;
  change(change: TabChange): Promise<void>;
}

export interface TabMemoryStore {
  forChat(account: bigint, place: ChatPlace): TabMemoryPort;
  /** A node pane's active tab (page, chat or an app). */
  forPane(account: bigint, nodeId: string): TabMemoryPort;
  /** Spaces deleted on their server: their chats' and panes' entries go, for every account here. */
  forgetNodes(nodeIds: readonly string[]): Promise<void>;
}

export interface TabRecords {
  /** The account's record key. */
  keyOf(account: bigint): string;
  /** Every account's record key on this device. */
  keys(): Promise<readonly string[]>;
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
}

export interface TabMemoryDeps {
  readonly records: TabRecords;
  readonly locks: ExclusiveLocks;
  readonly now: () => number;
  /** Told when a kept record could not be read and was started again. */
  readonly report: (error: unknown) => void;
}

export const paneMemoryKey = (nodeId: string): string => `pane:${nodeId}`;

export function tabMemoryStore({ records, locks, now, report }: TabMemoryDeps): TabMemoryStore {
  const own = (account: bigint): string => {
    if (account <= 0n) throw new Error(`open tabs are kept under a signed-in account, not cid ${account.toString()}`);
    return records.keyOf(account);
  };
  const read = async (record: string): Promise<TabMemory> => {
    const value: unknown = await records.get(record);
    try {
      return readTabMemory(value);
    } catch (error: unknown) {
      // A convenience, never a source of truth: an unreadable layout is started again, and said.
      report(error);
      return { chats: [] };
    }
  };
  const update = (record: string, step: (memory: TabMemory) => TabMemory): Promise<void> => locks.run(record, async (): Promise<void> => {
    await records.put(record, keptTabMemory(step(await read(record))));
  });

  const port = (account: bigint, key: string, node: string | null, pane: boolean): TabMemoryPort => {
    const record: string = own(account);
    return {
      key,
      load: async (): Promise<TabState> => stateOf(await read(record), key),
      change: (change: TabChange): Promise<void> => update(record, (m: TabMemory): TabMemory => noteChange(m, { key, node, pane }, change, now())),
    };
  };

  return {
    forChat: (account: bigint, place: ChatPlace): TabMemoryPort => port(account, conversationKeyOf(place), place.kind === 'node' ? place.nodeId : null, false),
    forPane: (account: bigint, nodeId: string): TabMemoryPort => port(account, paneMemoryKey(nodeId), nodeId, true),
    forgetNodes: async (nodeIds: readonly string[]): Promise<void> => {
      const gone: ReadonlySet<string> = new Set<string>(nodeIds);
      for (const record of await records.keys()) {
        await update(record, (m: TabMemory): TabMemory => forgetWhere(m, (c: ChatTabsEntry): boolean => c.node !== null && gone.has(c.node)));
      }
    },
  };
}
