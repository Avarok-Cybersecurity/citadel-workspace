/**
 * Which browser store the in-page agent keeps its accounts in, and whether the browser may
 * evict it. Both read the browser through the narrow surfaces below, so they are tested in
 * node against scripted ones, and run in a page against `navigator.storage` and `indexedDB`.
 */
import type { AgentStoreChoice } from './agent-transport.js';

/** What the probe needs of `navigator.storage`. */
export interface StorageProbeSurface {
    /** `navigator.storage.getDirectory`, absent where OPFS is. */
    getDirectory?: () => Promise<{
        getFileHandle(name: string, options: { create: boolean }): Promise<{ createWritable?: () => Promise<{ close(): Promise<void> }> }>;
        getDirectoryHandle(name: string): Promise<unknown>;
        removeEntry(name: string): Promise<void>;
    }>;
}

/** What the probe needs of `indexedDB`: present or not. */
export type IndexedDbSurface = { open(name: string): unknown; databases?: () => Promise<{ name?: string }[]> } | undefined;

const PROBE_FILE = '.citadel-agent-store-probe';

/**
 * OPFS where a file in it can be written (the agent writes through `createWritable`), else
 * IndexedDB, else nothing: a browser that can keep neither gets `null`, and the caller decides
 * whether to run an agent that forgets everything at reload.
 */
export async function probeAgentStore(
    storage: StorageProbeSurface | undefined,
    indexedDb: IndexedDbSurface,
    name: string,
): Promise<AgentStoreChoice | null> {
    if (await opfsWritable(storage)) return { kind: 'opfs', root: name };
    if (indexedDb !== undefined && typeof indexedDb.open === 'function') return { kind: 'indexeddb', database: name };
    return null;
}

/**
 * Whether an agent of this browser ever kept anything in `store`, without starting one. A browser
 * that cannot say is taken to have: the agent then reads the store itself.
 */
export async function agentStoreExists(
    store: AgentStoreChoice,
    storage: StorageProbeSurface | undefined,
    indexedDb: IndexedDbSurface,
): Promise<boolean> {
    switch (store.kind) {
        case 'in_memory':
            return false;
        case 'indexeddb': {
            if (typeof indexedDb?.databases !== 'function') return true;
            return (await indexedDb.databases()).some((database) => database.name === store.database);
        }
        case 'opfs':
            try {
                await (await storage?.getDirectory?.())?.getDirectoryHandle(store.root);
                return true;
            } catch (error) {
                return !(error instanceof Error && error.name === 'NotFoundError');
            }
    }
}

async function opfsWritable(storage: StorageProbeSurface | undefined): Promise<boolean> {
    // `navigator.storage` itself is absent in some engines (Linux WebKit) and webviews.
    if (typeof storage?.getDirectory !== 'function') return false;
    try {
        const root = await storage.getDirectory();
        const file = await root.getFileHandle(PROBE_FILE, { create: true });
        if (typeof file.createWritable !== 'function') return false;
        await (await file.createWritable()).close();
        await root.removeEntry(PROBE_FILE);
        return true;
    } catch {
        // A private window, a WebKit context with no OPFS: the probe says no, IndexedDB is next.
        return false;
    }
}

/** What persistence needs of `navigator.storage`. */
export interface PersistenceSurface {
    persisted?: () => Promise<boolean>;
    persist?: () => Promise<boolean>;
}

/**
 * - `persistent`: the browser will not evict the store under storage pressure.
 * - `may_be_evicted`: it may; the user should know accounts can be lost if the device clears
 *   site data, and can be asked again later (some browsers grant after more use).
 * - `unsupported`: the browser offers no way to ask.
 */
export type StoragePersistence = 'persistent' | 'may_be_evicted' | 'unsupported';

/** Whether the store is already persistent, without asking for anything. */
export async function storagePersistence(storage: PersistenceSurface | undefined): Promise<StoragePersistence> {
    if (typeof storage?.persisted !== 'function') return 'unsupported';
    return (await storage.persisted()) ? 'persistent' : 'may_be_evicted';
}

/**
 * Asks the browser to keep the store. Call only on a user's decision (a sign-in or an explicit
 * "keep me signed in on this device"): some browsers prompt, and some grant only on a gesture.
 */
export async function requestPersistentStorage(storage: PersistenceSurface | undefined): Promise<StoragePersistence> {
    const already = await storagePersistence(storage);
    if (already !== 'may_be_evicted' || typeof storage?.persist !== 'function') return already;
    return (await storage.persist()) ? 'persistent' : 'may_be_evicted';
}
