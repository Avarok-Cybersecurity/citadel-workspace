/**
 * Scripted stand-ins for the browser objects the WebRTC page host uses, for its tests
 * (rtc-page-host*.test.ts). Why fakes for RTCPeerConnection: node has none.
 */
import { afterEach } from 'node:test';
import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { RtcPageHost } from './rtc-page-host.js';
import type { BridgePortLike, PeerConnectionConfig, WorkerToPage } from './rtc-page-types.js';

export class Target extends EventTarget {
    fire(type: string, props: Record<string, unknown> = {}): void {
        this.dispatchEvent(Object.assign(new Event(type), props));
    }
}

export class FakeChannel extends Target {
    readyState = 'connecting';
    binaryType = 'blob';
    sent: Uint8Array[] = [];
    closed = false;
    bufferedAmount = 0;
    bufferedAmountLowThreshold = 0;
    constructor(readonly label: string, readonly init: Record<string, unknown>) { super(); }
    send(data: ArrayBuffer): void { this.sent.push(new Uint8Array(data.slice(0))); }
    close(): void { this.closed = true; }
    open(): void { this.readyState = 'open'; this.fire('open'); }
}

export class FakePeer extends Target {
    connectionState = 'new';
    channels: FakeChannel[] = [];
    calls: string[] = [];
    added: unknown[] = [];
    constructor(readonly config: PeerConnectionConfig) { super(); }
    createDataChannel(label: string, init: Record<string, unknown>): FakeChannel {
        const dc = new FakeChannel(label, init);
        this.channels.push(dc);
        return dc;
    }
    remoteDescription: { sdp: string } | null = null;
    async createOffer(options: { iceRestart: boolean }) { return { sdp: options.iceRestart ? 'restart-sdp' : 'offer-sdp' }; }
    async createAnswer() { return { sdp: 'answer-sdp' }; }
    /** A browser that never finds a candidate, nor says gathering is complete. */
    silent = false;
    async setLocalDescription(d: { type: string; sdp: string }) {
        this.calls.push(`local ${d.type}`);
        if (this.silent) return;
        // Candidates trickle in after the local description, then the end-of-gathering null.
        setTimeout(() => {
            this.fire('icecandidate', { candidate: { candidate: 'candidate:1 1 udp 1 127.0.0.1 5000 typ host', sdpMid: '0', sdpMLineIndex: 0 } });
            this.fire('icecandidate', { candidate: null });
        }, 1);
    }
    async setRemoteDescription(d: { type: string; sdp: string }) { this.remoteDescription = d; this.calls.push(`remote ${d.type} ${d.sdp}`); }
    refuse = new Set<string>(); // what this browser refuses, as WebKitGTK refused a port it called invalid
    async addIceCandidate(c: { candidate: string }) {
        if (this.refuse.has(c.candidate)) throw new DOMException('The port number is invalid', 'OperationError'); else this.added.push(c);
    }
    stats: Record<string, unknown>[] = [];
    async getStats() { return new Map(this.stats.map((stat) => [stat.id, stat])); }
    close(): void { this.calls.push('close'); }
}

export const ports: MessagePort[] = [];
afterEach(() => ports.splice(0).forEach((p) => p.close()));

export function bridge(fail = false) {
    const { port1, port2 } = new MessageChannel();
    ports.push(port1, port2);
    const peers: FakePeer[] = [];
    const host = new RtcPageHost(port1 as unknown as BridgePortLike, (config) => {
        if (fail) throw new Error('RTCPeerConnection is not defined');
        const pc = new FakePeer(config);
        peers.push(pc);
        return pc;
    });
    const fromHost: Record<string, unknown>[] = [];
    port2.on('message', (m: Record<string, unknown>) => fromHost.push(m));
    const send = (m: WorkerToPage, transfer: ArrayBuffer[] = []) => port2.postMessage(m, transfer);
    return { host, peers, fromHost, send };
}

// Test bound (PCND): ample for the scripted peers, which gather in a millisecond.
export const GATHER_DEADLINE_MS = 1000;

export const create = (peer: number, role: 'initiator' | 'responder', unreliable = false, relay_only = false, gather_deadline_ms = GATHER_DEADLINE_MS): WorkerToPage => ({
    op: 'create', peer, role, unreliable, relay_only, gather_deadline_ms,
    ice_servers: [{ urls: ['stun:127.0.0.1:25530'], username: null, credential: null }],
});
