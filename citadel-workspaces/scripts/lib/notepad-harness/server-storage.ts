/**
 * The server's own storage for one account, as the notepad harness needs it: the bytes of each file
 * under the key they were sent as, in this browser's IndexedDB so a reload, a second page and a page
 * killed while it was typing find what the server really has. Only the calls that would leave the
 * browser are answered here; the file list is kept by the shipped storage (OPFS).
 */
import type { RevfsIntent, RevfsIntentResult } from '@/types/revfs-intents';
import { revfsService } from '@/lib/revfs';

const DB: string = 'harness-server';
const FILES: string = 'files';

export interface ServerStorage {
  readonly bytes: (key: string) => Promise<Uint8Array | null>;
  readonly keep: (key: string, bytes: Uint8Array) => Promise<void>;
  /** Every save from now on is refused with these words; null lets them through. */
  refuse: string | null;
  /** How long each save takes, in ms. */
  takes: number;
  readonly saves: string[];
}

function open(): Promise<IDBDatabase> {
  return new Promise((done: (db: IDBDatabase) => void, fail: (e: unknown) => void): void => {
    const asked: IDBOpenDBRequest = indexedDB.open(DB, 1);
    asked.onupgradeneeded = (): void => { asked.result.createObjectStore(FILES); };
    asked.onsuccess = (): void => done(asked.result);
    asked.onerror = (): void => fail(asked.error);
  });
}
const settled = <T>(request: IDBRequest<T>): Promise<T> => new Promise((done: (v: T) => void, fail: (e: unknown) => void): void => { request.onsuccess = (): void => done(request.result); request.onerror = (): void => fail(request.error); });

/** Nothing kept from a run before: one engine shares its file storage between profiles. */
export async function forgetEverything(): Promise<void> {
  const files: FileSystemDirectoryHandle = await navigator.storage.getDirectory();
  for await (const name of (files as unknown as { keys: () => AsyncIterable<string> }).keys()) await files.removeEntry(name, { recursive: true });
  localStorage.clear();
}

interface Executes { execute: (intent: RevfsIntent) => Promise<RevfsIntentResult> }

export async function serverStorage(account: bigint): Promise<ServerStorage> {
  const db: IDBDatabase = await open();
  const server: ServerStorage = {
    bytes: async (key: string): Promise<Uint8Array | null> => (await settled(db.transaction(FILES).objectStore(FILES).get(key) as IDBRequest<Uint8Array | undefined>)) ?? null,
    keep: async (key: string, bytes: Uint8Array): Promise<void> => { await settled(db.transaction(FILES, 'readwrite').objectStore(FILES).put(bytes, key)); },
    refuse: null, takes: 40, saves: [],
  };
  revfsService.initialize({ openPeerChannel: async (): Promise<boolean> => false, sendP2PMessageReliable: async (): Promise<void> => undefined, getCurrentCid: async (): Promise<bigint> => account, sendInternalServiceRequest: async (): Promise<void> => undefined });
  const io: Executes = (revfsService as unknown as { io: Executes }).io;
  const shipped: Executes['execute'] = io.execute.bind(io);
  io.execute = async (intent: RevfsIntent): Promise<RevfsIntentResult> => {
    if (intent.type === 'backend-send-file') {
      await new Promise((done: (v: unknown) => void): void => { setTimeout(done, server.takes); });
      if (server.refuse !== null) return { type: 'backend-send-file', success: false, reason: server.refuse } as RevfsIntentResult;
      await server.keep(intent.virtualDir, intent.content);
      server.saves.push(intent.virtualDir);
      return { type: 'backend-send-file', success: true };
    }
    if (intent.type === 'backend-download-file') return { type: 'backend-download-file', success: true, downloadPath: '' };
    if (intent.type === 'backend-delete-file') return { type: 'backend-delete-file', success: true };
    if (intent.type === 'backend-read-pulled-chunk') {
      const all: Uint8Array | null = await server.bytes(intent.virtualDir);
      if (all === null) throw new Error(`the harness's server was never given ${intent.virtualDir}`);
      const from: number = Number(intent.offset);
      return { type: 'backend-read-pulled-chunk', answer: { kind: 'chunk', chunk: { offset: intent.offset, totalSize: BigInt(all.length), data: all.slice(from, from + intent.maxLen) } } } as RevfsIntentResult;
    }
    return shipped(intent);
  };
  return server;
}
