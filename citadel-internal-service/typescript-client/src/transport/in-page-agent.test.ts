/**
 * createInPageAgent against scripted browser surfaces (node has no OPFS): the store it chooses,
 * the explicit no-durable-store choice, and the values it sets. The real browsers are exercised
 * by the in-page agent's e2e.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createInPageAgent, IN_PAGE_STORE_LOCK_WAIT_MS, NoDurableAgentStoreError, type InPageAgentSettings } from './in-page-agent.js';
import { createAgentTransport, type WorkerLike } from './agent-transport.js';
import type { RtcPageHostDeps } from './rtc-page-types.js';

const writableOpfs = {
    getDirectory: async () => ({
        getFileHandle: async () => ({ createWritable: async () => ({ close: async () => {} }) }),
        removeEntry: async () => {},
        getDirectoryHandle: async () => ({}),
    }),
};
const noWorker = (): WorkerLike => { throw new Error('not started in these tests'); };
const pageHost: RtcPageHostDeps = {
    createPeerConnection: () => { throw new Error('no peer connection in these tests'); },
    createMessageChannel: () => { throw new Error('no channel in these tests'); },
};
// Test values (PCND): the SDK's conservative thresholds, as a production caller would pass.
const DIRECT_PATH = { probeIntervalMs: 2_000, probeTimeoutMs: 10_000, ackTimeoutMs: 10_000 };

function settings(over: Partial<InPageAgentSettings> = {}): InPageAgentSettings {
    return {
        createWorker: noWorker,
        storeName: 'citadel',
        withoutDurableStore: 'refuse',
        stunServers: ['a:1', 'b:2', 'c:3'],
        serverCertificate: 'required',
        tenantHostSuffix: '.staging.avarok.net',
        // Test values (PCND): any positive bound; nothing waits on them here.
        readyTimeoutMs: 30_000,
        leaseTtlMs: 15_000,
        rtcPageHost: null,
        networkSignals: { subscribe: () => () => undefined },
        liveness: { quietMs: 10_000, answerMs: 8_000, graceMs: 2_000 },
        directPathPolicy: DIRECT_PATH,
        browser: { storage: writableOpfs, indexedDb: { open: () => ({}) } },
        ...over,
    };
}

describe('createInPageAgent', () => {
    it('keeps accounts in OPFS where it can, sets the lock wait, and starts active with the lease', async () => {
        const agent = await createInPageAgent(settings());
        assert.deepEqual(agent.agent, {
            stun_servers: ['a:1', 'b:2', 'c:3'],
            backend: { kind: 'opfs', root: 'citadel' },
            server_certificate: 'required',
            store_lock_wait_ms: IN_PAGE_STORE_LOCK_WAIT_MS,
            role: { kind: 'active', lease_ttl_ms: 15_000 },
            webrtc: 'none',
            direct_path: { probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 },
            tenant_host_suffix: '.staging.avarok.net',
        });
        assert.equal(agent.rtcPageHost, null);
        assert.equal(agent.durable, true);
        assert.equal(agent.readyTimeoutMs, 30_000);
    });

    it('falls back to IndexedDB', async () => {
        const agent = await createInPageAgent(settings({ browser: { storage: {}, indexedDb: { open: () => ({}) } } }));
        assert.deepEqual(agent.agent.backend, { kind: 'indexeddb', database: 'citadel' });
    });

    it('refuses a browser that can keep nothing when told to, and runs in memory only when told to', async () => {
        const nothing = { storage: {}, indexedDb: undefined };
        await assert.rejects(createInPageAgent(settings({ browser: nothing })), NoDurableAgentStoreError);
        const forgetful = await createInPageAgent(settings({ browser: nothing, withoutDurableStore: 'run_in_memory' }));
        assert.deepEqual(forgetful.agent.backend, { kind: 'in_memory' });
        assert.equal(forgetful.durable, false);
        await assert.rejects(forgetful.startStandby(), /memory has nothing to mirror into/);
    });

    it('refuses a bound that is not a positive number', async () => {
        await assert.rejects(createInPageAgent(settings({ leaseTtlMs: 0 })), /leaseTtlMs/);
        await assert.rejects(createInPageAgent(settings({ readyTimeoutMs: Number.NaN })), /readyTimeoutMs/);
    });

    it('asks for direct P2P through the page host it is given, and hands that host to the transport', async () => {
        const agent = await createInPageAgent(settings({ rtcPageHost: pageHost }));
        assert.equal(agent.agent.webrtc, 'page_host');
        assert.equal(agent.rtcPageHost, pageHost);
        assert.doesNotThrow(() => createAgentTransport({ kind: 'worker', ...agent }));
        const relayed = await createInPageAgent(settings());
        assert.doesNotThrow(() => createAgentTransport({ kind: 'worker', ...relayed }));
    });

    it('refuses direct-path thresholds that are not positive numbers', async () => {
        for (const field of ['probeIntervalMs', 'probeTimeoutMs', 'ackTimeoutMs'] as const) {
            const directPathPolicy = { ...DIRECT_PATH, [field]: 0 };
            await assert.rejects(createInPageAgent(settings({ directPathPolicy })), new RegExp(field));
        }
    });
});
