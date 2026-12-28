/**
 * This account's chat documents in the agent's LocalDB. Every request names the LOCAL ACCOUNT's
 * cid, which the agent's ownership gate (citadel-internal-service requests/mod.rs) admits only
 * for the connection that owns that session; the device-wide cid 0 is readable by every account
 * signed in to the agent, so it is refused here outright. Keys name the account too, so a copy
 * never answers for another account even on a backend that shares one keyspace:
 *
 *   `cdoc-chat:<account>:<docId>#base`     the snapshot a reopen starts from
 *   `cdoc-chat:<account>:<docId>#pending`  the updates applied since that snapshot, in order
 *   `cdoc-chat:<account>:<docId>#beside`   versions made elsewhere, a digest a line; the agent's to write
 *   `cdoc-chat:<account>:<docId>#beside-<digest>-base`, `-pending`   each of those, as above
 *   `cdoc-chat:<account>:#index`           each docId with the peer's cid and the title (LWW stamp)
 *
 * Values are CBOR (bytes stay bytes, cids bigints), carried as the agent's byte values. A key
 * that is not there reads as nothing; a failed read is an error, never "nothing kept".
 *
 * The base and the index carry `store_version`, and one written in another layout is refused
 * rather than read. Version 2 dropped the migration fields of the first, unversioned layout
 * (the base's origin and an index entry's `held_apart`): read without them, two copies held
 * apart would be merged and hold the document twice.
 */
import { decode as cborDecode, encode as cborEncode } from 'cbor-x';
import { isGenuinelyAbsent } from '@/lib/storage/absence';
import { ownedBytes } from '@/lib/utils/encoding-utils';
import type { CdocChatTitleStamp } from '@/types/cdoc-chat-sync';
import type { ChatIndexEntry, ChatStoreBackend, ChatTabs, StoredBase, VersionBeside } from './chat-ports';
import { chatCopyLock, chatIndexLock } from './chat-tabs';
import { isChatDocId, readTitleStamp } from './chat-wire';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';

type Fields = Record<string, unknown>;

export const CHAT_STORE_VERSION: number = 2;

function ensureStoreVersion(v: Fields, what: string): void {
  if (v.store_version !== CHAT_STORE_VERSION) {
    throw new Error(`${what} was written in another layout (store version ${String(v.store_version ?? 1)}; this client reads ${CHAT_STORE_VERSION})`);
  }
}

const prefix = (account: bigint): string => `cdoc-chat:${account.toString()}:`;
const docKey = (account: bigint, docId: string, record: 'base' | 'pending' | 'beside' | `beside-${string}-${'base' | 'pending'}`): string => {
  if (!isChatDocId(docId)) throw new Error(`not a chat document id: "${docId}"`);
  return `${prefix(account)}${docId}#${record}`;
};
const indexKey = (account: bigint): string => `${prefix(account)}#index`;

function fields(value: unknown, what: string): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${what} is not in the shape this client writes`);
  return value as Fields;
}

const copy = (view: ArrayBufferView): Uint8Array => new Uint8Array(view.buffer, view.byteOffset, view.byteLength).slice();

function readBase(value: unknown): StoredBase {
  const v: Fields = fields(value, 'the stored chat document');
  ensureStoreVersion(v, 'the stored chat document');
  if (typeof v.doc_version !== 'number' || !ArrayBuffer.isView(v.snapshot)) {
    throw new Error('the stored chat document is not in the shape this client writes');
  }
  return { docVersion: v.doc_version, snapshot: copy(v.snapshot) };
}

function readPending(value: unknown): readonly Uint8Array[] {
  const updates: unknown = fields(value, 'the stored updates').updates;
  if (!Array.isArray(updates) || !updates.every((u: unknown): boolean => ArrayBuffer.isView(u))) throw new Error('the stored updates are not in the shape this client writes');
  return updates.map((u: ArrayBufferView): Uint8Array => copy(u));
}

/** The digests, one a line, as the agent writes them. */
function readBeside(value: Uint8Array): readonly string[] {
  const digests: string[] = new TextDecoder('utf-8', { fatal: true }).decode(value).split('\n').filter((line: string): boolean => line !== '');
  if (!digests.every((digest: string): boolean => /^[0-9a-f]{64}$/.test(digest))) throw new Error('the list of versions beside a chat document is not in the shape the agent writes');
  return digests;
}

interface IndexRecord {
  readonly doc_id: string;
  readonly peer_cid: bigint;
  readonly title: CdocChatTitleStamp | null;
}

/** A list, not an object keyed by id: an id is the peer's data, and `__proto__` is a valid one. */
function readIndex(value: unknown): Map<string, ChatIndexEntry> {
  const v: Fields = fields(value, 'the chat documents index');
  ensureStoreVersion(v, 'the chat documents index');
  const entries: unknown = v.entries;
  if (!Array.isArray(entries)) throw new Error('the chat documents index is not in the shape this client writes');
  const index: Map<string, ChatIndexEntry> = new Map<string, ChatIndexEntry>();
  for (const raw of entries) {
    const e: Fields = fields(raw, 'an index entry');
    if (typeof e.doc_id !== 'string' || typeof e.peer_cid !== 'bigint') throw new Error('an index entry names no document or no peer');
    index.set(e.doc_id, { peerCid: e.peer_cid, title: e.title === null ? null : readTitleStamp(e.title) });
  }
  return index;
}

/**
 * `tabs` is this browser's windows, which share the agent and so these keys: a read-modify-write
 * (the index here, a document's copy in the keeper and the inbox) takes its turn across them.
 */
export function localDbChatStore(account: bigint, db: LocalDbPort, tabs: ChatTabs): ChatStoreBackend {
  if (account <= 0n) throw new Error(`chat documents are kept under the local account, not cid ${account.toString()}`);
  const bytes = async (key: string): Promise<Uint8Array | undefined> => {
    try {
      return (await db.get(account, key))?.value;
    } catch (error: unknown) {
      if (isGenuinelyAbsent(error)) return undefined;
      throw error;
    }
  };
  const get = async (key: string): Promise<unknown> => {
    const found: Uint8Array | undefined = await bytes(key);
    return found === undefined ? undefined : cborDecode(found);
  };
  const remove = async (key: string): Promise<void> => {
    try {
      await db.delete(account, key);
    } catch (error: unknown) {
      if (!isGenuinelyAbsent(error)) throw error;
    }
  };
  const put = (key: string, value: unknown): Promise<void> => db.set(account, key, ownedBytes(cborEncode(value)));
  const index = async (): Promise<Map<string, ChatIndexEntry>> => {
    const stored: unknown = await get(indexKey(account));
    return stored === undefined ? new Map<string, ChatIndexEntry>() : readIndex(stored);
  };
  return {
    exclusive: <T>(docId: string, step: () => Promise<T>): Promise<T> => tabs.exclusive(chatCopyLock(account, docId), step),
    wrote: (docId: string, writer: object): void => tabs.wrote(account, docId, writer),
    onWrote: (listener: (docId: string, writer: object | null) => void): (() => void) => tabs.onWrote(account, listener),
    loadBase: async (docId: string): Promise<StoredBase | null> => {
      const stored: unknown = await get(docKey(account, docId, 'base'));
      return stored === undefined ? null : readBase(stored);
    },
    saveBase: (docId: string, base: StoredBase): Promise<void> =>
      put(docKey(account, docId, 'base'), { store_version: CHAT_STORE_VERSION, doc_version: base.docVersion, snapshot: base.snapshot }),
    loadPending: async (docId: string): Promise<readonly Uint8Array[]> => {
      const stored: unknown = await get(docKey(account, docId, 'pending'));
      return stored === undefined ? [] : readPending(stored);
    },
    savePending: (docId: string, updates: readonly Uint8Array[]): Promise<void> => put(docKey(account, docId, 'pending'), { updates: [...updates] }),
    versionsBeside: async (docId: string): Promise<readonly string[]> => {
      const list: Uint8Array | undefined = await bytes(docKey(account, docId, 'beside'));
      return list === undefined ? [] : readBeside(list);
    },
    loadBeside: async (docId: string, digest: string): Promise<VersionBeside | null> => {
      const [base, pending]: [unknown, unknown] = await Promise.all([get(docKey(account, docId, `beside-${digest}-base`)), get(docKey(account, docId, `beside-${digest}-pending`))]);
      if (base === undefined && pending === undefined) return null;
      return { digest, base: base === undefined ? null : readBase(base), pending: pending === undefined ? [] : readPending(pending) };
    },
    dropBeside: async (docId: string, { digest }: VersionBeside): Promise<void> => {
      await remove(docKey(account, docId, `beside-${digest}-base`));
      await remove(docKey(account, docId, `beside-${digest}-pending`));
    },
    loadEntry: async (docId: string): Promise<ChatIndexEntry | null> => (await index()).get(docId) ?? null,
    saveEntry: (docId: string, entry: ChatIndexEntry): Promise<void> => {
      if (!isChatDocId(docId)) return Promise.reject(new Error(`not a chat document id: "${docId}"`));
      const step = async (): Promise<void> => {
        const all: Map<string, ChatIndexEntry> = await index();
        all.set(docId, entry);
        const entries: IndexRecord[] = [...all].map(([id, e]: [string, ChatIndexEntry]): IndexRecord => ({ doc_id: id, peer_cid: e.peerCid, title: e.title }));
        await put(indexKey(account), { store_version: CHAT_STORE_VERSION, entries });
      };
      // Read-modify-write: one at a time across this browser's windows, or one window's entry erases another's.
      return tabs.exclusive(chatIndexLock(account), step);
    },
  };
}
