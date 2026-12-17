/**
 * An in-page agent that stopped without saying so, through the production transport over a real
 * MessageChannel (why a channel: worker-agent.test.ts). The agent's end is scripted.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { createAgentTransport } from './agent-transport.js';
import type { AgentFramePort, AgentTransport, WasmTransportBindings, WorkerLike } from './agent-transport.js';
import type { NetworkHintReason } from './network-signals.js';
import type { AgentLivenessPolicy } from './agent-liveness.js';
import { until } from './test-until.js';

// Test bounds (PCND): short, for an agent that never answers.
const QUICK: AgentLivenessPolicy = { quietMs: 40, answerMs: 150, graceMs: 50 };
/** For an agent that does answer: asked as often, and a loaded runner is never called silent. */
const PATIENT: AgentLivenessPolicy = { ...QUICK, graceMs: 10_000 };
/** Never due by itself within a test, so only being shown asks. */
const ONLY_WHEN_SHOWN: AgentLivenessPolicy = { ...QUICK, quietMs: 60_000 };

const open: MessagePort[] = [];
const transports: AgentTransport[] = [];
afterEach(async () => {
    for (const t of transports.splice(0)) await t.close();
    open.splice(0).forEach((p) => p.close());
});

/** A page with one agent up. `answers` is whether that agent replies to a request. */
async function page(liveness: AgentLivenessPolicy, answers: boolean) {
    const asked: string[] = [];
    const closed: string[] = [];
    const frames: string[] = [];
    const workers: { terminated: boolean }[] = [];
    let show: (reason: NetworkHintReason) => void = () => undefined;
    const createWorker = (): WorkerLike => {
        const { port1, port2 } = new MessageChannel();
        open.push(port1, port2);
        port2.on('message', (m: { kind: string; data?: string }) => {
            if (m.kind === 'start') port2.postMessage({ kind: 'ready' });
            if (m.kind !== 'frame') return;
            const id = (JSON.parse(m.data!) as { Request: { GetSessions: { request_id: string } } }).Request.GetSessions.request_id;
            asked.push(id);
            if (answers) port2.postMessage({ kind: 'frame', data: JSON.stringify({ Response: { GetSessionsResponse: { cid: 0, sessions: [], request_id: id } } }) });
        });
        const worker = {
            terminated: false,
            onmessage: null as WorkerLike['onmessage'],
            onerror: null as WorkerLike['onerror'],
            postMessage: (m: unknown, transfer: unknown[]) => port1.postMessage(m, transfer as MessagePort[]),
            terminate() { this.terminated = true; port1.close(); },
        };
        workers.push(worker);
        port1.on('message', (data: unknown) => worker.onmessage?.({ data }));
        return worker;
    };
    const bind = async (port: AgentFramePort): Promise<void> => port.attach((f) => frames.push(f), (why) => closed.push(why));
    const transport = createAgentTransport({
        kind: 'worker', createWorker, rtcPageHost: null, readyTimeoutMs: 10_000, liveness,
        agent: {
            stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1000,
            role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none', direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net',
        },
        networkSignals: { subscribe: (onHint) => { show = onHint; return () => undefined; } },
    });
    transports.push(transport);
    const wasm: WasmTransportBindings = { init: async () => undefined, restart: async () => undefined, init_with_port: bind, restart_with_port: bind };
    await transport.connect(wasm);
    return { asked, closed, frames, workers, transport, wasm, hint: (reason: NetworkHintReason) => show(reason) };
}

describe('an in-page agent that has gone silent', () => {
    it('is ended and reported, so that the next reconnect starts another', async () => {
        const p = await page(QUICK, false);
        await until('the end', () => p.closed.length > 0);
        assert.match(p.closed[0], /stopped answering/);
        assert.equal(p.workers[0].terminated, true);
        await p.transport.reconnect(p.wasm);
        assert.equal(p.workers.length, 2);
    });

    it('is replaced once when two reconnects overlap, as the page and the agent\'s socket both report it', async () => {
        // Integration (an-in-page-agent-that-stops-is-replaced): one stop, two new agents.
        const p = await page(QUICK, false);
        await until('the end', () => p.closed.length > 0);
        await Promise.all([p.transport.reconnect(p.wasm), p.transport.reconnect(p.wasm)]);
        assert.equal(p.workers.length, 2);
    });

    it('is asked as soon as the page is shown again, and not for any other network change', async () => {
        const p = await page(ONLY_WHEN_SHOWN, false);
        p.hint('online');
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(p.asked.length, 0);
        p.hint('shown');
        await until('the end', () => p.closed.length > 0);
        assert.equal(p.asked.length, 1);
    });

    it('is left alone while it answers, and the client never sees the question', async () => {
        const p = await page(PATIENT, true);
        await until('three questions', () => p.asked.length >= 3);
        assert.deepEqual(p.closed, []);
        assert.deepEqual(p.frames, []);
    });
});
