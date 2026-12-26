/**
 * The Worker transport against a real MessageChannel standing in for the Worker.
 *
 * Why a channel and not the real worker: node has no Web Worker and cannot load the
 * wasm agent. A MessagePort has the same postMessage/onmessage surface a Worker does,
 * so everything here is the production transport code; only the agent on the far end
 * is a scripted test double. The real worker agent is exercised end to end by
 * citadel-internal-service-wasm-agent/e2e (docs/IN-PAGE-AGENT.md).
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { createAgentTransport as productionTransport } from './agent-transport.js';
import { AgentStoreHeldError } from './agent-errors.js';
import type { AgentFramePort, AgentTransport, AgentTransportConfig, InPageAgentConfig, WasmTransportBindings, WorkerLike } from './agent-transport.js';
import type { BridgePortLike } from './rtc-page-types.js';
import type { NetworkHintReason, NetworkSignals } from './network-signals.js';
import type { AgentLivenessPolicy } from './agent-liveness.js';
import { until } from './test-until.js';

const AGENT: InPageAgentConfig = {
    stun_servers: ['127.0.0.1:25530', '127.0.0.1:25531', '127.0.0.1:25532'],
    backend: { kind: 'in_memory' },
    server_certificate: 'self_signed_accepted',
    // Test bound (PCND): no store is shared here, so the wait is never reached.
    store_lock_wait_ms: 1000,
    role: { kind: 'active', lease_ttl_ms: 15_000 },
    webrtc: 'none',
    direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net',
};
// Test bound (PCND): long enough for a loaded runner, short enough to fail fast.
const READY_TIMEOUT_MS = 10_000;

/** No network changes (PCND: the signals are required); the hint tests drive their own. */
const NO_SIGNALS: NetworkSignals = { subscribe: () => () => undefined };

/** Never asks within a test (PCND: the policy is required); the liveness tests set their own. */
const PATIENT: AgentLivenessPolicy = { quietMs: 60_000, answerMs: 60_000, graceMs: 60_000 };

const open: MessagePort[] = [];
const transports: AgentTransport[] = [];
// Each transport is closed too: a live one goes on watching its agent, which would hold node open.
afterEach(async () => {
    for (const transport of transports.splice(0)) await transport.close();
    open.splice(0).forEach((p) => p.close());
});

function createAgentTransport(config: AgentTransportConfig): AgentTransport {
    const transport = productionTransport(config);
    transports.push(transport);
    return transport;
}

/** A Worker-shaped page end, and the agent end the test scripts. */
function channel(): { worker: WorkerLike & { terminated: boolean }; agent: MessagePort; received: unknown[]; delivered: unknown[] } {
    const { port1, port2 } = new MessageChannel();
    open.push(port1, port2);
    const received: unknown[] = [];
    port2.on('message', (m: unknown) => received.push(m));
    const worker = {
        terminated: false,
        onmessage: null as WorkerLike['onmessage'],
        onerror: null as WorkerLike['onerror'],
        postMessage: (m: unknown, transfer: unknown[]) => port1.postMessage(m, transfer as MessagePort[]),
        terminate() { this.terminated = true; port1.close(); },
    };
    const delivered: unknown[] = [];
    port1.on('message', (data: unknown) => {
        worker.onmessage?.({ data });
        delivered.push(data);
    });
    return { worker, agent: port2, received, delivered };
}

/** Records what the WASM client is asked to bind; the port is then driven as Rust drives it. */
function wasmRecorder(): WasmTransportBindings & { ports: AgentFramePort[]; calls: string[] } {
    const rec = {
        ports: [] as AgentFramePort[],
        calls: [] as string[],
        init: async (url: string) => { rec.calls.push(`init ${url}`); },
        restart: async (url: string) => { rec.calls.push(`restart ${url}`); },
        init_with_port: async (port: AgentFramePort) => { rec.calls.push('init_with_port'); rec.ports.push(port); },
        restart_with_port: async (port: AgentFramePort) => { rec.calls.push('restart_with_port'); rec.ports.push(port); },
    };
    return rec;
}

describe('worker agent transport', () => {
    it('starts the agent with its config, then binds the client once the agent is ready', async () => {
        const { worker, agent, received } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        await until('the start', () => received.length > 0);
        assert.deepEqual(received, [{ kind: 'start', config: AGENT }]);
        assert.deepEqual(wasm.calls, [], 'not bound before ready');
        agent.postMessage({ kind: 'ready' });
        await connecting;
        assert.deepEqual(wasm.calls, ['init_with_port']);
    });

    it('carries frames both ways, wrapped in the envelope on the wire', async () => {
        const { worker, agent, received } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        const frames: string[] = [];
        wasm.ports[0].attach((f) => frames.push(f), () => assert.fail('closed'));
        wasm.ports[0].send('{"Request":1}');
        agent.postMessage({ kind: 'frame', data: '{"Response":2}' });
        await until('a frame each way', () => received.length > 1 && frames.length > 0);
        assert.deepEqual(received.slice(1), [{ kind: 'frame', data: '{"Request":1}' }]);
        assert.deepEqual(frames, ['{"Response":2}']);
        wasm.ports[0].detach();
    });

    it('holds frames that arrive before the client attaches, and delivers them in order', async () => {
        const { worker, agent, delivered } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        agent.postMessage({ kind: 'frame', data: 'a' });
        agent.postMessage({ kind: 'frame', data: 'b' });
        await connecting;
        await until('both frames on the page', () => delivered.length > 2);
        const frames: string[] = [];
        wasm.ports[0].attach((f) => frames.push(f), () => {});
        assert.deepEqual(frames, ['a', 'b']);
    });

    it('holds frames while the client is detached for a restart, then delivers them', async () => {
        const { worker, agent, delivered } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        const before: string[] = [];
        wasm.ports[0].attach((f) => before.push(f), () => {});
        wasm.ports[0].detach();
        agent.postMessage({ kind: 'frame', data: 'during restart' });
        await until('the frame on the page', () => delivered.length > 1);
        const after: string[] = [];
        wasm.ports[0].attach((f) => after.push(f), () => {});
        assert.deepEqual(before, []);
        assert.deepEqual(after, ['during restart']);
    });

    it('rejects, and stops the worker, when the agent reports a fatal error before ready', async () => {
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'fatal', reason: 'invalid --stun-servers' });
        await assert.rejects(connecting, /invalid --stun-servers/);
        assert.equal(worker.terminated, true);
        assert.deepEqual(wasm.calls, []);
    });

    it('rejects with AgentStoreHeldError, and stops the worker, when another agent holds the store', async () => {
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'store_held', store: 'citadel-agent-store/opfs/x' });
        await assert.rejects(connecting, (err: unknown) => err instanceof AgentStoreHeldError && err.store === 'citadel-agent-store/opfs/x');
        assert.equal(worker.terminated, true);
        assert.deepEqual(wasm.calls, []);
    });

    it('rejects, and stops the worker, when the agent never says ready', async () => {
        const { worker } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: 50, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        await assert.rejects(transport.connect(wasmRecorder()), /not ready within 50 ms/);
        assert.equal(worker.terminated, true);
    });

    it('tells the client the agent is gone when it dies after ready, and refuses later sends', async () => {
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        const closed: string[] = [];
        wasm.ports[0].attach(() => {}, (why) => closed.push(why));
        agent.postMessage({ kind: 'fatal', reason: 'node ended' });
        await until('the end', () => closed.length > 0);
        assert.deepEqual(closed, ['node ended']);
        assert.throws(() => wasm.ports[0].send('x'), /closed/);
    });

    it('treats a message outside the envelope as a dead agent, not as a frame', async () => {
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        const frames: string[] = [];
        const closed: string[] = [];
        wasm.ports[0].attach((f) => frames.push(f), (why) => closed.push(why));
        agent.postMessage({ kind: 'frame', data: 42 });
        await until('the end', () => closed.length > 0);
        assert.deepEqual(frames, []);
        assert.equal(closed.length, 1);
        assert.match(closed[0], /outside the envelope/);
    });

    it('ends the worker on close, so the store it holds is free for the next leader', async () => {
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        const closed: string[] = [];
        wasm.ports[0].attach(() => {}, (why) => closed.push(why));
        await transport.close();
        assert.equal(worker.terminated, true);
        assert.equal(closed.length, 1);
        assert.throws(() => wasm.ports[0].send('x'), /closed/);
    });

    it('starts a fresh agent on reconnect after close, never re-binding the ended one', async () => {
        let created = 0;
        const transport = createAgentTransport({
            kind: 'worker',
            createWorker: () => { created += 1; const c = channel(); queueMicrotask(() => c.agent.postMessage({ kind: 'ready' })); return c.worker; },
            agent: AGENT,
            readyTimeoutMs: READY_TIMEOUT_MS,
            rtcPageHost: null,
            networkSignals: NO_SIGNALS, liveness: PATIENT,
        });
        const wasm = wasmRecorder();
        await transport.connect(wasm);
        await transport.close();
        await transport.reconnect(wasm);
        assert.equal(created, 2);
        assert.notEqual(wasm.ports[0], wasm.ports[1]);
    });

    it('re-binds the same live agent on reconnect instead of starting a second one', async () => {
        let created = 0;
        const { worker, agent } = channel();
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => { created += 1; return worker; }, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT });
        const wasm = wasmRecorder();
        const connecting = transport.connect(wasm);
        agent.postMessage({ kind: 'ready' });
        await connecting;
        await transport.reconnect(wasm);
        assert.equal(created, 1);
        assert.deepEqual(wasm.calls, ['init_with_port', 'restart_with_port']);
        assert.equal(wasm.ports[0], wasm.ports[1]);
    });

    it('forwards each network hint to the agent while it lives, and stops when it ends', async () => {
        const { worker, agent, received } = channel();
        let hint: ((reason: NetworkHintReason) => void) | null = null;
        const signals: NetworkSignals = { subscribe: (onHint) => { hint = onHint; return () => { hint = null; }; } };
        const transport = createAgentTransport({ kind: 'worker', createWorker: () => worker, agent: AGENT, readyTimeoutMs: READY_TIMEOUT_MS, rtcPageHost: null, networkSignals: signals, liveness: PATIENT });
        const connecting = transport.connect(wasmRecorder());
        agent.postMessage({ kind: 'ready' });
        await connecting;
        assert.ok(hint, 'the transport listens for network changes');
        (hint as (reason: NetworkHintReason) => void)('offline');
        (hint as (reason: NetworkHintReason) => void)('online');
        await until('both hints', () => received.length > 2);
        assert.deepEqual(received.slice(1), [{ kind: 'network_hint', reason: 'offline' }, { kind: 'network_hint', reason: 'online' }]);
        await transport.close();
        assert.equal(hint, null, 'an ended agent is not told');
    });

    it("hands the agent the page WebRTC host's port when webrtc is page_host, and serves it", async () => {
        const { worker, agent, received } = channel();
        const made: string[] = [];
        const transport = createAgentTransport({
            kind: 'worker', createWorker: () => worker, agent: { ...AGENT, webrtc: 'page_host' }, readyTimeoutMs: READY_TIMEOUT_MS,
            rtcPageHost: {
                createPeerConnection: () => { made.push('pc'); throw new Error('no RTCPeerConnection here'); },
                createMessageChannel: () => {
                    const pair = new MessageChannel();
                    open.push(pair.port1, pair.port2);
                    return { port1: pair.port1 as unknown as BridgePortLike, port2: pair.port2 };
                },
            },
            networkSignals: NO_SIGNALS, liveness: PATIENT,
        });
        const connecting = transport.connect(wasmRecorder());
        await until('the start', () => received.length > 0);
        const start = received[0] as { kind: string; config: InPageAgentConfig; rtc_port: MessagePort };
        assert.equal(start.kind, 'start');
        assert.equal(start.config.webrtc, 'page_host');
        const replies: unknown[] = [];
        start.rtc_port.on('message', (m: unknown) => replies.push(m));
        open.push(start.rtc_port);
        start.rtc_port.postMessage({ op: 'create', peer: 1, role: 'initiator', unreliable: false, relay_only: false, ice_servers: [] });
        start.rtc_port.postMessage({ op: 'offer', id: 1, peer: 1 });
        agent.postMessage({ kind: 'ready' });
        await connecting;
        await until('the reply', () => replies.length > 0);
        assert.deepEqual(made, ['pc']);
        assert.deepEqual(replies, [{ kind: 'reply', id: 1, error: 'this page cannot create a peer connection: Error: no RTCPeerConnection here', failure: null, description: null, route: null }]);
    });
});
