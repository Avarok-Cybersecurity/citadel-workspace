/**
 * The store probe and persistence decision against scripted browser surfaces: node has no
 * OPFS or StorageManager. The real ones are exercised in Chromium and WebKit by the in-page
 * agent's e2e (citadel-internal-service-wasm-agent/e2e).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { agentStoreExists, probeAgentStore, requestPersistentStorage, storagePersistence, type StorageProbeSurface } from './agent-store.js';

function opfs(opts: { writable: boolean; throws?: boolean }): StorageProbeSurface & { removed: string[] } {
    const removed: string[] = [];
    return {
        removed,
        getDirectory: async () => {
            if (opts.throws) throw new Error('unknown transient reason');
            return {
                getFileHandle: async () => (opts.writable ? { createWritable: async () => ({ close: async () => {} }) } : {}),
                getDirectoryHandle: async () => ({}),
            removeEntry: async (name: string) => { removed.push(name); },
            };
        },
    };
}
const idb = { open: () => ({}) };

describe('agent store probe', () => {
    it('chooses OPFS where a file in it can be written, and leaves no probe file behind', async () => {
        const storage = opfs({ writable: true });
        assert.deepEqual(await probeAgentStore(storage, idb, 'acct'), { kind: 'opfs', root: 'acct' });
        assert.deepEqual(storage.removed, ['.citadel-agent-store-probe']);
    });

    it('falls back to IndexedDB where OPFS is refused or cannot write', async () => {
        assert.deepEqual(await probeAgentStore(opfs({ writable: false, throws: true }), idb, 'a'), { kind: 'indexeddb', database: 'a' });
        assert.deepEqual(await probeAgentStore(opfs({ writable: false }), idb, 'a'), { kind: 'indexeddb', database: 'a' });
        assert.deepEqual(await probeAgentStore({}, idb, 'a'), { kind: 'indexeddb', database: 'a' });
    });

    it('answers null, not memory, when the browser can keep neither', async () => {
        assert.equal(await probeAgentStore({}, undefined, 'a'), null);
    });

    it('falls back to IndexedDB where the page has no navigator.storage at all (Linux WebKit)', async () => {
        assert.deepEqual(await probeAgentStore(undefined, idb, 'a'), { kind: 'indexeddb', database: 'a' });
        assert.equal(await probeAgentStore(undefined, undefined, 'a'), null);
    });
});

describe('whether an agent ever kept anything here', () => {
    const missing = (name: string): Error => Object.assign(new Error('gone'), { name });
    const opfs = (fails: Error | null): StorageProbeSurface => ({
        getDirectory: async () => ({
            getFileHandle: async () => ({}),
            removeEntry: async () => {},
            getDirectoryHandle: async (name: string) => { if (fails !== null) throw fails; return { name }; },
        }),
    });
    const root = { kind: 'opfs', root: 'a' } as const;

    it('asks OPFS for the directory, and takes only "not found" for no', async () => {
        assert.equal(await agentStoreExists(root, opfs(null), undefined), true);
        assert.equal(await agentStoreExists(root, opfs(missing('NotFoundError')), undefined), false);
        assert.equal(await agentStoreExists(root, opfs(missing('SecurityError')), undefined), true);
    });

    it('asks IndexedDB for the database, and takes a browser that cannot list them for yes', async () => {
        const database = { kind: 'indexeddb', database: 'a' } as const;
        const listing = (...names: string[]) => ({ open: () => ({}), databases: async () => names.map((name) => ({ name })) });
        assert.equal(await agentStoreExists(database, undefined, listing('b', 'a')), true);
        assert.equal(await agentStoreExists(database, undefined, listing('b')), false);
        assert.equal(await agentStoreExists(database, undefined, idb), true);
    });

    it('knows that memory keeps nothing', async () => {
        assert.equal(await agentStoreExists({ kind: 'in_memory' }, opfs(null), idb), false);
    });
});

describe('storage persistence', () => {
    it('reports without asking', async () => {
        let asked = 0;
        const storage = { persisted: async () => false, persist: async () => { asked += 1; return true; } };
        assert.equal(await storagePersistence(storage), 'may_be_evicted');
        assert.equal(asked, 0);
    });

    it('asks only when not yet persistent, and reports what the browser granted', async () => {
        let asked = 0;
        const granted = { persisted: async () => false, persist: async () => { asked += 1; return true; } };
        assert.equal(await requestPersistentStorage(granted), 'persistent');
        const refused = { persisted: async () => false, persist: async () => { asked += 1; return false; } };
        assert.equal(await requestPersistentStorage(refused), 'may_be_evicted');
        const already = { persisted: async () => true, persist: async () => { asked += 1; return true; } };
        assert.equal(await requestPersistentStorage(already), 'persistent');
        assert.equal(asked, 2);
    });

    it('says unsupported where the browser offers no way to ask', async () => {
        assert.equal(await requestPersistentStorage({}), 'unsupported');
    });

    it('says unsupported where the page has no navigator.storage at all', async () => {
        assert.equal(await storagePersistence(undefined), 'unsupported');
        assert.equal(await requestPersistentStorage(undefined), 'unsupported');
    });
});
