/**
 * The standby against a MessageChannel standing in for its Worker (node has no Web Worker):
 * production page code, a scripted agent on the far end. The real standby runs in the e2e.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { StandbyAgent } from './standby-agent.js';
import { AgentStoreHeldError } from './agent-errors.js';
import type { InPageAgentConfig, WorkerLike } from './agent-transport.js';
import { until } from './test-until.js';

const STORE: Omit<InPageAgentConfig, 'role'> = {
    stun_servers: ['a:1', 'b:2', 'c:3'],
    backend: { kind: 'opfs', root: 'citadel' },
    server_certificate: 'required',
    // Test bound (PCND): no store is shared here.
    store_lock_wait_ms: 1000,
    webrtc: 'none',
    direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net',
};
// Test bound (PCND): long enough for a loaded runner, short enough to fail fast.
const READY_MS = 10_000;

const open: MessagePort[] = [];
afterEach(() => open.splice(0).forEach((p) => p.close()));

function channel(): { worker: WorkerLike & { terminated: boolean }; agent: MessagePort; received: unknown[] } {
    const { port1, port2 } = new MessageChannel();
    open.push(port1, port2);
    const received: unknown[] = [];
    port2.on('message', (m: unknown) => received.push(m));
    const worker = {
        terminated: false,
        onmessage: null as WorkerLike['onmessage'],
        onerror: null as WorkerLike['onerror'],
        postMessage: (m: unknown) => port1.postMessage(m),
        terminate() { this.terminated = true; port1.close(); },
    };
    port1.on('message', (data: unknown) => worker.onmessage?.({ data }));
    return { worker, agent: port2, received };
}

const lease = { GetWriterLease: { request_id: 'r' } };
const answer = (n: number) => ({ kind: 'handover', response: { WriterLeaseState: { cid: 0n, lease: null, request_id: `${n}` } } });

describe('standby agent', () => {
    it('starts its worker as a standby, and matches answers to requests in order', async () => {
        const { worker, agent, received } = channel();
        const starting = StandbyAgent.start(() => worker, STORE, READY_MS);
        agent.postMessage({ kind: 'ready' });
        const standby = await starting;
        const first = standby.request(lease);
        const second = standby.request(lease);
        agent.postMessage(answer(1));
        agent.postMessage(answer(2));
        assert.equal(((await first) as { WriterLeaseState: { request_id: string } }).WriterLeaseState.request_id, '1');
        assert.equal(((await second) as { WriterLeaseState: { request_id: string } }).WriterLeaseState.request_id, '2');
        await until('the start and a request', () => received.length > 1);
        assert.deepEqual((received[0] as { config: InPageAgentConfig }).config.role, { kind: 'standby' });
        assert.equal((received[1] as { kind: string }).kind, 'handover');
    });

    it('is refused as the active agent is when another tab holds the store', async () => {
        const { worker, agent } = channel();
        const starting = StandbyAgent.start(() => worker, STORE, READY_MS);
        agent.postMessage({ kind: 'store_held', store: 's' });
        await assert.rejects(starting, AgentStoreHeldError);
        assert.equal(worker.terminated, true);
    });

    it('rejects what is waiting when its worker dies, and refuses what is asked after', async () => {
        const { worker, agent } = channel();
        const starting = StandbyAgent.start(() => worker, STORE, READY_MS);
        agent.postMessage({ kind: 'ready' });
        const standby = await starting;
        const waiting = standby.request(lease);
        agent.postMessage({ kind: 'fatal', reason: 'gone' });
        await assert.rejects(waiting, /gone/);
        await assert.rejects(standby.request(lease), /closed/);
    });
});
