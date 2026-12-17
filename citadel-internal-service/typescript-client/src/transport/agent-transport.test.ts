/**
 * Selection is explicit (PCND): no kind, an unknown kind or a missing bound is an error
 * at construction, never a silent fall-back to the loopback socket.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentTransport } from './agent-transport.js';
import { createLoopbackTransport } from './loopback-websocket.js';
import { createWorkerTransport } from './worker-agent.js';
import type { AgentFramePort, AgentTransportConfig, InPageAgentConfig, WasmTransportBindings } from './agent-transport.js';
import type { NetworkSignals } from './network-signals.js';
import type { AgentLivenessPolicy } from './agent-liveness.js';

/** No network changes (PCND: the signals are required); nothing here starts an agent. */
const NO_SIGNALS: NetworkSignals = { subscribe: () => () => undefined };
/** Never due in a test (PCND: the policy is required). */
const PATIENT: AgentLivenessPolicy = { quietMs: 60_000, answerMs: 60_000, graceMs: 60_000 };

function wasmRecorder(): WasmTransportBindings & { calls: string[] } {
    const calls: string[] = [];
    return {
        calls,
        init: async (url: string) => { calls.push(`init ${url}`); },
        restart: async (url: string) => { calls.push(`restart ${url}`); },
        init_with_port: async (_: AgentFramePort) => { calls.push('init_with_port'); },
        restart_with_port: async (_: AgentFramePort) => { calls.push('restart_with_port'); },
    };
}

describe('loopback WebSocket transport', () => {
    it('hands the URL to the WASM client exactly as before: init, then restart', async () => {
        const transport = createAgentTransport({ kind: 'loopback-websocket', url: 'wss://127.0.0.1:12345' });
        const wasm = wasmRecorder();
        await transport.connect(wasm);
        await transport.reconnect(wasm);
        assert.deepEqual(wasm.calls, ['init wss://127.0.0.1:12345', 'restart wss://127.0.0.1:12345']);
        assert.equal(transport.kind, 'loopback-websocket');
    });
});

describe('transport selection', () => {
    it('refuses a config with no kind', () => {
        assert.throws(() => createAgentTransport({ url: 'ws://x' } as unknown as AgentTransportConfig), /kind/);
    });

    it('refuses an unknown kind', () => {
        assert.throws(() => createAgentTransport({ kind: 'service-worker' } as unknown as AgentTransportConfig), /service-worker/);
    });

    it('refuses a worker transport without a positive ready bound', () => {
        for (const readyTimeoutMs of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
            assert.throws(
                () => createAgentTransport({
                    kind: 'worker',
                    createWorker: () => { throw new Error('not reached'); },
                    agent: { stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1000,
                        role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
                        direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net' },
                    readyTimeoutMs,
                    rtcPageHost: null,
                    networkSignals: NO_SIGNALS, liveness: PATIENT,
                }),
                /readyTimeoutMs/,
                String(readyTimeoutMs),
            );
        }
    });

    it('refuses a worker transport whose WebRTC host disagrees with the agent config', () => {
        const agent = (webrtc: 'page_host' | 'none'): InPageAgentConfig =>
            ({ stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1000,
                role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc,
                direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net' });
        const host = { createPeerConnection: () => { throw new Error('not reached'); }, createMessageChannel: () => { throw new Error('not reached'); } };
        const worker = () => { throw new Error('not reached'); };
        assert.throws(
            () => createAgentTransport({ kind: 'worker', createWorker: worker, agent: agent('page_host'), readyTimeoutMs: 1, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT }),
            /needs an rtcPageHost/,
        );
        assert.throws(
            () => createAgentTransport({ kind: 'worker', createWorker: worker, agent: agent('none'), readyTimeoutMs: 1, rtcPageHost: host, networkSignals: NO_SIGNALS, liveness: PATIENT }),
            /must be null/,
        );
        assert.throws(
            () => createAgentTransport({ kind: 'worker', createWorker: worker, agent: { ...agent('none'), webrtc: undefined } as unknown as InPageAgentConfig, readyTimeoutMs: 1, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT }),
            /agent.webrtc/,
        );
    });

    it('refuses a loopback transport with an empty URL', () => {
        assert.throws(() => createAgentTransport({ kind: 'loopback-websocket', url: '' }), /url/);
    });
});

describe('building the transport a page chose, without the other', () => {
    it('makes each kind with the checks createAgentTransport makes', async () => {
        assert.throws(() => createLoopbackTransport(''), /url/);
        const loopback = createLoopbackTransport('wss://127.0.0.1:12345');
        const wasm = wasmRecorder();
        await loopback.connect(wasm);
        assert.deepEqual([loopback.kind, wasm.calls], ['loopback-websocket', ['init wss://127.0.0.1:12345']]);

        const agent: InPageAgentConfig = { stun_servers: ['a:1', 'b:2', 'c:3'], backend: { kind: 'in_memory' }, server_certificate: 'required', store_lock_wait_ms: 1000,
            role: { kind: 'active', lease_ttl_ms: 15_000 }, webrtc: 'none',
            direct_path: { probe_interval_ms: 2000, probe_timeout_ms: 10000, ack_timeout_ms: 10000 }, tenant_host_suffix: '.work.avarok.net' };
        const worker = () => { throw new Error('not reached'); };
        assert.throws(() => createWorkerTransport({ kind: 'worker', createWorker: worker, agent, readyTimeoutMs: 0, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT }), /readyTimeoutMs/);
        assert.equal(createWorkerTransport({ kind: 'worker', createWorker: worker, agent, readyTimeoutMs: 1, rtcPageHost: null, networkSignals: NO_SIGNALS, liveness: PATIENT }).kind, 'worker');
        assert.throws(
            () => createWorkerTransport({ kind: 'worker', createWorker: worker, agent, readyTimeoutMs: 1, rtcPageHost: null } as unknown as Parameters<typeof createWorkerTransport>[0]),
            /networkSignals/,
        );
    });
});
