/**
 * The installed agent over WebTransport on UDP 127.0.0.1 (citadel-internal-service-connector
 * `io_interface/webtransport`). The agent's certificate is self-signed and lasts at most 14
 * days; the page pins it by SHA-256 (`serverCertificateHashes`), so no CA is involved.
 *
 * One session carries one bidirectional control stream of length-prefixed InternalServicePayload
 * JSON (wt-frames.ts), which the WASM client drives in port mode exactly as it drives the in-page
 * agent. The agent also opens one unidirectional stream announcing the hashes it serves now and
 * next; each announcement goes to `onAnnouncement`, which is how the page keeps a hash that will
 * still work after the agent rotates its certificate.
 *
 * SBIO: the session comes from `open`, the hashes from `hashes`; neither is read here directly.
 */
import type { AgentFramePort, AgentTransport, WasmTransportBindings } from './agent-transport.js';
import { certHashBytes, encodeFrame, FrameDecoder, parseAnnouncement } from './wt-frames.js';

/** The parts of a browser `WebTransport` this transport uses. */
export interface WtSession {
    readonly ready: Promise<unknown>;
    readonly closed: Promise<unknown>;
    readonly incomingUnidirectionalStreams: ReadableStream<ReadableStream<Uint8Array>>;
    createBidirectionalStream(): Promise<{ readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> }>;
    close(): void;
}

/** Opens a session to `url` accepting a server certificate whose SHA-256 is one of `hashes`. */
export type OpenWebTransport = (url: string, hashes: readonly string[]) => WtSession;

export interface LoopbackWebTransportConfig {
    kind: 'loopback-webtransport';
    /** `https://127.0.0.1:<port>/citadel-agent/v1`. */
    url: string;
    /** Asked before every session: the hashes to pin, in the order the page trusts them. */
    hashes: () => Promise<readonly string[]>;
    open: OpenWebTransport;
    /** Every announcement a connected session receives, already validated. */
    onAnnouncement: (hashes: readonly string[]) => void;
    /** How long a session may take to become ready before the attempt is abandoned. */
    readyTimeoutMs: number;
}

/** The browser's WebTransport, pinned to `hashes`. The one production `OpenWebTransport`. */
export const openBrowserWebTransport: OpenWebTransport = (url, hashes) => {
    const Ctor = (globalThis as { WebTransport?: new (url: string, options: unknown) => WtSession }).WebTransport;
    if (Ctor === undefined) throw new Error('this browser has no WebTransport');
    return new Ctor(url, {
        serverCertificateHashes: hashes.map((h) => ({ algorithm: 'sha-256', value: certHashBytes(h) })),
    });
};

function reasonOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/** One live session, as the frame duplex the WASM client attaches to. */
class WtFramePort implements AgentFramePort {
    private onFrame: ((frame: string) => void) | null = null;
    private onClose: ((reason: string) => void) | null = null;
    private readonly held: string[] = [];
    private closedWith: string | null = null;
    private writing: Promise<void> = Promise.resolve();

    constructor(
        private readonly session: WtSession,
        private readonly writer: WritableStreamDefaultWriter<Uint8Array>,
    ) {}

    get closed(): boolean {
        return this.closedWith !== null;
    }

    send(frame: string): void {
        if (this.closedWith !== null) throw new Error(`the agent's WebTransport session is closed: ${this.closedWith}`);
        const bytes: Uint8Array = encodeFrame(frame);
        // Chained, so frames leave in the order they were sent; a failed write ends the session.
        this.writing = this.writing.then(() => this.writer.write(bytes)).catch((e: unknown) => this.close(`a write failed: ${reasonOf(e)}`));
    }

    attach(onFrame: (frame: string) => void, onClose: (reason: string) => void): void {
        this.onFrame = onFrame;
        this.onClose = onClose;
        for (const frame of this.held.splice(0)) onFrame(frame);
        if (this.closedWith !== null) onClose(this.closedWith);
    }

    detach(): void {
        this.onFrame = null;
        this.onClose = null;
    }

    deliver(frame: string): void {
        if (this.onFrame) this.onFrame(frame);
        else this.held.push(frame);
    }

    close(reason: string): void {
        if (this.closedWith !== null) return;
        this.closedWith = reason;
        try { this.session.close(); } catch { /* already closed */ }
        this.onClose?.(reason);
    }
}

async function readFrames(readable: ReadableStream<Uint8Array>, onFrame: (frame: string) => void): Promise<string> {
    const reader = readable.getReader();
    const decoder = new FrameDecoder();
    for (;;) {
        const { done, value } = await reader.read();
        if (done) return decoder.pending > 0 ? 'the stream ended mid-frame' : 'the agent ended the stream';
        for (const frame of decoder.push(value)) onFrame(frame);
    }
}

function bounded<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms} ms`)), ms); });
    return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Announcements arrive on the agent's first unidirectional stream; a malformed one is dropped. */
async function readAnnouncements(session: WtSession, onAnnouncement: (hashes: readonly string[]) => void): Promise<void> {
    const streams = session.incomingUnidirectionalStreams.getReader();
    const first = await streams.read();
    streams.releaseLock();
    if (first.done) return;
    await readFrames(first.value, (text: string) => {
        try {
            onAnnouncement(parseAnnouncement(text));
        } catch (e: unknown) {
            console.warn(`[agent] ignored a malformed certificate announcement: ${reasonOf(e)}`);
        }
    });
}

export class LoopbackWebTransport implements AgentTransport {
    readonly kind = 'loopback-webtransport' as const;
    private port: WtFramePort | null = null;

    constructor(private readonly config: LoopbackWebTransportConfig) {}

    private async start(): Promise<WtFramePort> {
        const hashes: readonly string[] = await this.config.hashes();
        if (hashes.length === 0) throw new Error('no certificate hash to pin for the agent');
        const session: WtSession = this.config.open(this.config.url, hashes);
        try {
            await bounded(session.ready, this.config.readyTimeoutMs, 'the agent\'s WebTransport session');
            const control = await session.createBidirectionalStream();
            const port = new WtFramePort(session, control.writable.getWriter());
            void readFrames(control.readable, (f: string) => port.deliver(f)).then(
                (why: string) => port.close(why),
                (e: unknown) => port.close(`the control stream failed: ${reasonOf(e)}`),
            );
            void session.closed.then(() => port.close('the agent closed the session'), (e: unknown) => port.close(`the session failed: ${reasonOf(e)}`));
            void readAnnouncements(session, this.config.onAnnouncement).catch((e: unknown) => console.warn(`[agent] announcement stream ended: ${reasonOf(e)}`));
            return port;
        } catch (e: unknown) {
            try { session.close(); } catch { /* never opened */ }
            throw e;
        }
    }

    async connect(wasm: WasmTransportBindings): Promise<void> {
        this.port = await this.start();
        await wasm.init_with_port(this.port);
    }

    /** The same session while it lives; a new one, with the hashes asked again, once it has died. */
    async reconnect(wasm: WasmTransportBindings): Promise<void> {
        if (this.port === null || this.port.closed) this.port = await this.start();
        await wasm.restart_with_port(this.port);
    }

    /** Ends this page's session; the agent itself outlives every page. */
    async close(): Promise<void> {
        this.port?.close('the page closed its session with the agent');
    }
}

/** The WebTransport transport; every field must be given (PCND). */
export function createLoopbackWebTransport(config: LoopbackWebTransportConfig): AgentTransport {
    if (typeof config.url !== 'string' || !config.url.startsWith('https://')) throw new Error('loopback-webtransport needs an https:// url');
    if (!Number.isFinite(config.readyTimeoutMs) || config.readyTimeoutMs <= 0) throw new Error('loopback-webtransport needs a positive readyTimeoutMs');
    return new LoopbackWebTransport(config);
}
