/**
 * The one record of how far the reader has read each conversation, per session, on this device.
 *
 * Why here and not in a transport: the three chats keep read state three ways, and none covers
 * all of them. A direct chat marks each message read in the agent; a node channel holds a server
 * cursor, written only when the reader sends read receipts; a peer group keeps nothing but its
 * notification. The pane needs one answer for all three, so it keeps this mark itself, moved at
 * the single place it tells any transport "read" (read-mark-history).
 *
 * IndexedDB through storage-utils (async, as every browser store here). A memory copy answers
 * reads that follow a write in the same tab without waiting on the database.
 */
import { dbGet, dbPut } from '@/lib/storage-utils';
import type { ReadMark } from '@/lib/chat-scroll/opening';

export interface ReadMarkStore {
  get(key: string): Promise<ReadMark | null>;
  put(key: string, mark: ReadMark): Promise<void>;
}

/** One mark per signed-in session and conversation: two accounts in one browser never share one. */
export function readMarkKey(sessionCid: bigint, conversationKey: string): string {
  return `chat-read-mark:${sessionCid.toString()}:${conversationKey}`;
}

function isReadMark(value: unknown): value is ReadMark {
  if (typeof value !== 'object' || value === null) return false;
  const { messageId, at } = value as Record<string, unknown>;
  return typeof messageId === 'string' && typeof at === 'number' && Number.isFinite(at);
}

/** The store over any key-value backend; the browser's is `browserReadMarks`. */
export function readMarkStore(backend: { read: (key: string) => Promise<unknown>; write: (key: string, value: ReadMark) => Promise<void> }): ReadMarkStore {
  const memory: Map<string, ReadMark> = new Map<string, ReadMark>();
  return {
    get: async (key: string): Promise<ReadMark | null> => {
      const held: ReadMark | undefined = memory.get(key);
      if (held !== undefined) return held;
      const stored: unknown = await backend.read(key);
      return isReadMark(stored) ? stored : null;
    },
    put: async (key: string, mark: ReadMark): Promise<void> => {
      memory.set(key, mark);
      await backend.write(key, mark);
    },
  };
}

export const browserReadMarks: ReadMarkStore = readMarkStore({
  read: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
  write: (key: string, value: ReadMark): Promise<void> => dbPut('keyValue', key, value),
});
