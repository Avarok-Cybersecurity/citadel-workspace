/**
 * Where a chat's recently opened documents and files are kept: the agent's LocalDB, under the
 * local account, beside that account's chat documents (lib/cdoc/chat/chat-local-db.ts). The agent
 * outlives a sign-out, so the list is there when the person signs back in, in any browser on it.
 *
 *   `chat-recent:<account>:<conversationKey>`  { store_version, entries: [{ kind, id, title, opened_at }] }
 *   `chat-recent:<account>:#index`             { store_version, chats: [{ place, opened_at }] }
 *
 * The index names which chats have a list, for the file manager's Recently opened (recent-index.ts):
 * the entries themselves are only ever in the chats' lists. `#` is in no conversation key.
 *
 * CBOR, as the chat documents' records are. The device-wide cid 0 is refused: every account on
 * the agent can read it. A key that is not there reads as an empty list; a failed read or write is
 * an error, never "nothing opened". Read-modify-write takes its turn across this browser's windows.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import { isGenuinelyAbsent } from '@/lib/storage/absence';
import { ownedBytes } from '@/lib/utils/encoding-utils';
import type { ExclusiveLocks } from '@/lib/storage/web-locks';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';
import { noteOpened, type Opening, type OpenedRecord, type RecentKind } from './recent-items';
import { conversationKeyOf, keptPlace, readPlace, type ChatPlace } from './chat-place';
import { noteChatOpened, openedAcross, type ChatOpened, type OpenedAcross } from './recent-index';

export const RECENT_STORE_VERSION: number = 1;

/** One chat's recent list, for one account. */
export interface RecentPort {
  list(): Promise<readonly OpenedRecord[]>;
  noteOpened(opening: Opening): Promise<void>;
}

export interface RecentStore {
  forChat(account: bigint, place: ChatPlace): RecentPort;
  /** Recently opened in every chat this account keeps a list for, newest first. */
  across(account: bigint): Promise<readonly OpenedAcross[]>;
}

export interface RecentStoreDeps {
  readonly db: LocalDbPort;
  readonly locks: ExclusiveLocks;
  /** Wall-clock milliseconds: compared across devices on the same agent. */
  readonly now: () => number;
}

const recentKey = (account: bigint, conversationKey: string): string => `chat-recent:${account.toString()}:${conversationKey}`;
const indexKey = (account: bigint): string => recentKey(account, '#index');

const isKind = (value: unknown): value is RecentKind => value === 'document' || value === 'file';

const fields = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {});

function versioned(value: unknown, list: string): unknown[] {
  const v: Record<string, unknown> = fields(value);
  if (v.store_version !== RECENT_STORE_VERSION) {
    throw new Error(`the recent documents list was written in another layout (store version ${String(v.store_version)}; this client reads ${RECENT_STORE_VERSION})`);
  }
  const items: unknown = v[list];
  if (!Array.isArray(items)) throw new Error('the recent documents list is not in the shape this client writes');
  return items;
}

function readChats(value: unknown): ChatOpened[] {
  return versioned(value, 'chats').map((raw: unknown): ChatOpened => {
    const c: Record<string, unknown> = fields(raw);
    if (typeof c.opened_at !== 'number') throw new Error('a chat named by the recently opened list is not in the shape this client writes');
    return { place: readPlace(c.place), openedAt: c.opened_at };
  });
}

function readEntries(value: unknown): OpenedRecord[] {
  return versioned(value, 'entries').map((raw: unknown): OpenedRecord => {
    const e: Record<string, unknown> = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
    if (!isKind(e.kind) || typeof e.id !== 'string' || typeof e.title !== 'string' || typeof e.opened_at !== 'number') {
      throw new Error('an entry of the recent documents list is not in the shape this client writes');
    }
    return { kind: e.kind, id: e.id, title: e.title, openedAt: e.opened_at };
  });
}

export function chatRecentStore({ db, locks, now }: RecentStoreDeps): RecentStore {
  const own = (account: bigint): bigint => {
    if (account <= 0n) throw new Error(`recent documents are kept under the local account, not cid ${account.toString()}`);
    return account;
  };
  const read = async <T>(account: bigint, key: string, parse: (value: unknown) => T[]): Promise<T[]> => {
    let found: { readonly value: Uint8Array } | null;
    try {
      found = await db.get(account, key);
    } catch (error: unknown) {
      if (isGenuinelyAbsent(error)) return [];
      throw error;
    }
    return found === null ? [] : parse(cborDecode(found.value));
  };
  const write = (account: bigint, key: string, list: string, items: readonly unknown[]): Promise<void> =>
    db.set(account, key, ownedBytes(cborEncode({ store_version: RECENT_STORE_VERSION, [list]: items })));
  const listOf = (account: bigint, place: ChatPlace): Promise<OpenedRecord[]> => read(account, recentKey(account, conversationKeyOf(place)), readEntries);

  return {
    forChat: (account: bigint, place: ChatPlace): RecentPort => {
      own(account);
      const key: string = recentKey(account, conversationKeyOf(place));
      return {
        list: (): Promise<OpenedRecord[]> => listOf(account, place),
        // The chat's list first, then the index that names it: a list the index has yet to name is
        // missing from Recently opened until the next open, never an index naming a list not written.
        noteOpened: (opening: Opening): Promise<void> => locks.run(key, async (): Promise<void> => {
          const at: number = now();
          const records: OpenedRecord[] = noteOpened(await listOf(account, place), opening, at);
          await write(account, key, 'entries', records.map((r: OpenedRecord) => ({ kind: r.kind, id: r.id, title: r.title, opened_at: r.openedAt })));
          const latest: OpenedRecord | undefined = records[0];
          if (latest === undefined) return;
          await locks.run(indexKey(account), async (): Promise<void> => {
            const chats: ChatOpened[] = noteChatOpened(await read(account, indexKey(account), readChats), place, latest.openedAt);
            await write(account, indexKey(account), 'chats', chats.map((c: ChatOpened) => ({ place: keptPlace(c.place), opened_at: c.openedAt })));
          });
        }),
      };
    },
    across: async (account: bigint): Promise<readonly OpenedAcross[]> => {
      const chats: ChatOpened[] = await read(own(account), indexKey(account), readChats);
      return openedAcross(await Promise.all(chats.map(async (c: ChatOpened) => ({ place: c.place, records: await listOf(account, c.place) }))));
    },
  };
}
