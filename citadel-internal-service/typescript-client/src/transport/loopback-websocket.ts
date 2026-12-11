/**
 * The installed agent on a loopback WebSocket: the WASM client opens the socket itself,
 * exactly as it did before transports existed.
 */
import type { AgentTransport, WasmTransportBindings } from './agent-transport.js';

export class LoopbackWebSocketTransport implements AgentTransport {
    readonly kind = 'loopback-websocket' as const;

    constructor(private readonly url: string) {}

    connect(wasm: WasmTransportBindings): Promise<void> {
        return wasm.init(this.url);
    }

    reconnect(wasm: WasmTransportBindings): Promise<void> {
        return wasm.restart(this.url);
    }

    /** The WASM client closed the socket; the installed agent is not this page's to end. */
    async close(): Promise<void> {}
}

/** The loopback transport to `url`, which must be given (PCND). */
export function createLoopbackTransport(url: string): AgentTransport {
    if (typeof url !== 'string' || url.length === 0) {
        throw new Error('loopback-websocket transport needs a non-empty url');
    }
    return new LoopbackWebSocketTransport(url);
}
