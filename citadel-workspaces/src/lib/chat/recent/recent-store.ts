/**
 * Where a chat's recently opened documents and files are kept: the agent's LocalDB, under the
 * local account, beside that account's chat documents (lib/cdoc/chat/chat-local-db.ts). The agent
 * outlives a sign-out, so the list is there when the person signs back in, in any browser on it.
 *
 *   `chat-recent:<account>:<conversationKey>`  { store_version, entries: [{ kind, id, title, opened_at }] }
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

export const RECENT_STORE_VERSION: number = 1;

/** One chat's recent list, for one account. */
export interface RecentPort {
  list(): Promise<readonly OpenedRecord[]>;
  noteOpened(opening: Opening): Promise<void>;
}

export interface RecentStore {
  forChat(account: bigint, conversationKey: string): RecentPort;
}

export interface RecentStoreDeps {
  readonly db: LocalDbPort;
  readonly locks: ExclusiveLocks;
  /** Wall-clock milliseconds: compared across devices on the same agent. */
  readonly now: () => number;
}

const recentKey = (account: bigint, conversationKey: string): string => `chat-recent:${account.toString()}:${conversationKey}`;

const isKind = (value: unknown): value is RecentKind => value === 'document' || value === 'file';

function readEntries(value: unknown): OpenedRecord[] {
  const v: Record<string, unknown> = typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  if (v.store_version !== RECENT_STORE_VERSION) {
    throw new Error(`the recent documents list was written in another layout (store version ${String(v.store_version)}; this client reads ${RECENT_STORE_VERSION})`);
  }
  if (!Array.isArray(v.entries)) throw new Error('the recent documents list is not in the shape this client writes');
  return v.entries.map((raw: unknown): OpenedRecord => {
    const e: Record<string, unknown> = typeof raw === 'object' && raw !== null ? raw as Record<string, unknown> : {};
    if (!isKind(e.kind) || typeof e.id !== 'string' || typeof e.title !== 'string' || typeof e.opened_at !== 'number') {
      throw new Error('an entry of the recent documents list is not in the shape this client writes');
    }
    return { kind: e.kind, id: e.id, title: e.title, openedAt: e.opened_at };
  });
}

export function chatRecentStore({ db, locks, now }: RecentStoreDeps): RecentStore {
  return {
    forChat: (account: bigint, conversationKey: string): RecentPort => {
      if (account <= 0n) throw new Error(`recent documents are kept under the local account, not cid ${account.toString()}`);
      const key: string = recentKey(account, conversationKey);
      const list = async (): Promise<OpenedRecord[]> => {
        let found: { readonly value: Uint8Array } | null;
        try {
          found = await db.get(account, key);
        } catch (error: unknown) {
          if (isGenuinelyAbsent(error)) return [];
          throw error;
        }
        return found === null ? [] : readEntries(cborDecode(found.value));
      };
      const save = (records: readonly OpenedRecord[]): Promise<void> => db.set(account, key, ownedBytes(cborEncode({
        store_version: RECENT_STORE_VERSION,
        entries: records.map((r: OpenedRecord) => ({ kind: r.kind, id: r.id, title: r.title, opened_at: r.openedAt })),
      })));
      return {
        list,
        noteOpened: (opening: Opening): Promise<void> => locks.run(key, async (): Promise<void> => {
          await save(noteOpened(await list(), opening, now()));
        }),
      };
    },
  };
}
