/**
 * The WebTransport transport over a session made of real Web Streams: what the page writes is
 * what a fake agent reads, and the other way round. Mocked: only the browser's WebTransport
 * constructor (`open`), since node has none; every frame passes through the production codec.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentFramePort, WasmTransportBindings } from './agent-transport.js';
import { createAgentTransport } from './agent-transport.js';
import { createLoopbackWebTransport, type LoopbackWebTransportConfig, type WtSession } from './loopback-webtransport.js';
import { encodeFrame, FrameDecoder } from './wt-frames.js';

const URL_: string = 'https://127.0.0.1:22345/citadel-agent/v1';
const HASH_A: string = 'a'.repeat(64);
const HASH_B: string = 'b'.repeat(64);

interface FakeAgent {
    session: WtSession;
    /** Frames the page sent, decoded. */
    received: string[];
    say(frame: string): Promise<void>;
    announce(text: string): Promise<void>;
    end(): void;
    closedByPage: boolean;
}

function fakeAgent(): FakeAgent {
    const toAgent = new TransformStream<Uint8Array, Uint8Array>();
    const toPage = new TransformStream<Uint8Array, Uint8Array>();
    const announcements = new TransformStream<Uint8Array, Uint8Array>();
    let endSession: () => void = () => undefined;
    const closed = new Promise<void>((resolve) => { endSession = resolve; });
    const received: string[] = [];
    const decoder = new FrameDecoder();
    void (async () => {
        const reader = toAgent.readable.getReader();
        for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            received.push(...decoder.push(value));
        }
    })();
    const toPageWriter = toPage.writable.getWriter();
    const announceWriter = announcements.writable.getWriter();
    const agent: FakeAgent = {
        received,
        closedByPage: false,
        session: {
            ready: Promise.resolve(),
            closed,
            incomingUnidirectionalStreams: new ReadableStream<ReadableStream<Uint8Array>>({ start(c) { c.enqueue(announcements.readable); } }),
            createBidirectionalStream: async () => ({ readable: toPage.readable, writable: toAgent.writable }),
            close: () => { agent.closedByPage = true; endSession(); },
        },
        say: (frame: string) => toPageWriter.write(encodeFrame(frame)),
        announce: (text: string) => announceWriter.write(encodeFrame(text)),
        end: () => endSession(),
    };
    return agent;
}

function bindings(): WasmTransportBindings & { ports: AgentFramePort[] } {
    const ports: AgentFramePort[] = [];
    const record = async (port: AgentFramePort): Promise<void> => { ports.push(port); };
    return {
        ports,
        init: async () => { throw new Error('url mode is not this transport'); },
        restart: async () => { throw new Error('url mode is not this transport'); },
        init_with_port: record,
        restart_with_port: record,
    };
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

function config(over: Partial<LoopbackWebTransportConfig>): LoopbackWebTransportConfig {
    // Test default (PCND): a bound far above the in-process session's microseconds.
    return { kind: 'loopback-webtransport', url: URL_, hashes: async () => [HASH_A], open: () => { throw new Error('no session'); }, onAnnouncement: () => undefined, readyTimeoutMs: 1_000, ...over };
}

describe('the loopback WebTransport transport', () => {
    it('carries frames both ways, in order, and pins the hashes it was given', async () => {
        const agent = fakeAgent();
        const opened: { url: string; hashes: readonly string[] }[] = [];
        const transport = createLoopbackWebTransport(config({ hashes: async () => [HASH_A, HASH_B], open: (url, hashes) => { opened.push({ url, hashes }); return agent.session; } }));
        const wasm = bindings();
        await transport.connect(wasm);
        assert.deepEqual(opened, [{ url: URL_, hashes: [HASH_A, HASH_B] }]);
        const port = wasm.ports[0];
        const heard: string[] = [];
        await agent.say('{"early":1}');
        await tick();
        port.attach((f) => heard.push(f), () => undefined);
        port.send('{"a":1}');
        port.send('{"b":2}');
        await agent.say('{"late":2}');
        await tick();
        assert.deepEqual(agent.received, ['{"a":1}', '{"b":2}']);
        assert.deepEqual(heard, ['{"early":1}', '{"late":2}'], 'a frame before attach is held, not lost');
    });

    it('hands every valid announcement on and drops a malformed one', async () => {
        const agent = fakeAgent();
        const seen: (readonly string[])[] = [];
        const transport = createLoopbackWebTransport(config({ open: () => agent.session, onAnnouncement: (h) => seen.push(h) }));
        await transport.connect(bindings());
        await agent.announce(JSON.stringify({ v: 1, hashes: [HASH_A] }));
        await agent.announce('{"v":1,"hashes":["nope"]}');
        await agent.announce(JSON.stringify({ v: 1, hashes: [HASH_A, HASH_B] }));
        await tick();
        assert.deepEqual(seen, [[HASH_A], [HASH_A, HASH_B]]);
    });

    it('reports the session ending to the client, and reconnects on a NEW session asking the hashes again', async () => {
        const first = fakeAgent();
        const second = fakeAgent();
        const sessions = [first.session, second.session];
        let asked = 0;
        const transport = createLoopbackWebTransport(config({ hashes: async () => { asked += 1; return [asked === 1 ? HASH_A : HASH_B]; }, open: () => { const s = sessions.shift(); if (!s) throw new Error('no more'); return s; } }));
        const wasm = bindings();
        await transport.connect(wasm);
        const reasons: string[] = [];
        wasm.ports[0].attach(() => undefined, (r) => reasons.push(r));
        first.end();
        await tick();
        assert.equal(reasons.length, 1);
        assert.throws(() => wasm.ports[0].send('{}'), /closed/);
        await transport.reconnect(wasm);
        assert.equal(asked, 2);
        assert.notEqual(wasm.ports[1], wasm.ports[0]);
        wasm.ports[1].send('{"again":1}');
        await tick();
        assert.deepEqual(second.received, ['{"again":1}']);
    });

    it('closes the session when the page closes', async () => {
        const agent = fakeAgent();
        const transport = createLoopbackWebTransport(config({ open: () => agent.session }));
        await transport.connect(bindings());
        await transport.close();
        assert.ok(agent.closedByPage);
    });

    it('refuses to open with no hash, and abandons a session that never becomes ready', async () => {
        await assert.rejects(createLoopbackWebTransport(config({ hashes: async () => [] })).connect(bindings()), /no certificate hash/);
        const agent = fakeAgent();
        const stuck: WtSession = { ...agent.session, ready: new Promise(() => undefined) };
        await assert.rejects(createLoopbackWebTransport(config({ open: () => stuck, readyTimeoutMs: 20 })).connect(bindings()), /longer than 20 ms/);
        assert.ok(agent.closedByPage, 'the abandoned session is closed');
    });

    it('is reachable through createAgentTransport and checks its config', () => {
        assert.equal(createAgentTransport(config({})).kind, 'loopback-webtransport');
        assert.throws(() => createLoopbackWebTransport(config({ url: 'ws://127.0.0.1:1' })), /https/);
        assert.throws(() => createLoopbackWebTransport(config({ readyTimeoutMs: 0 })), /readyTimeoutMs/);
    });
});
