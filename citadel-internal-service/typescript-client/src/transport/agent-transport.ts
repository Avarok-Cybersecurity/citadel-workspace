/**
 * How the page reaches its agent (docs/IN-PAGE-AGENT.md in citadel-internal-service).
 *
 * Desktop: the installed agent on a loopback WebSocket, the WASM client's original path.
 * Mobile: the agent compiled to wasm32 in a dedicated Worker, reached by postMessage.
 *
 * Either way the WASM client speaks the same InternalServicePayload JSON frames; only the
 * carrier differs. Selection is explicit: there is no default kind (PCND).
 */
import { createLoopbackTransport } from './loopback-websocket.js';
import type { RtcPageHostDeps } from './rtc-page-types.js';
import type { NetworkSignals } from './network-signals.js';
import type { AgentLivenessPolicy } from './agent-liveness.js';
import { createWorkerTransport } from './worker-agent.js';
import { createLoopbackWebTransport, type LoopbackWebTransportConfig } from './loopback-webtransport.js';

/**
 * The page's half of the frame duplex the WASM client drives in port mode
 * (citadel-internal-service-wasm-client `carrier_port.rs`). `attach` replaces any handlers
 * attached before; frames that arrived with none attached are delivered first, in order.
 * `detach` holds frames again, so a client restarting over the same agent loses none.
 */
export interface AgentFramePort {
    send(frame: string): void;
    attach(onFrame: (frame: string) => void, onClose: (reason: string) => void): void;
    detach(): void;
}

/** The four WASM client entry points a transport binds through. */
export interface WasmTransportBindings {
    init(url: string): Promise<void>;
    restart(url: string): Promise<void>;
    init_with_port(port: AgentFramePort): Promise<void>;
    restart_with_port(port: AgentFramePort): Promise<void>;
}

export type AgentTransportKind = 'loopback-websocket' | 'loopback-webtransport' | 'worker';

export interface AgentTransport {
    readonly kind: AgentTransportKind;
    /** Bind the WASM client to the agent for the first time. */
    connect(wasm: WasmTransportBindings): Promise<void>;
    /** Bind it again after its link died (the UI's retry). */
    reconnect(wasm: WasmTransportBindings): Promise<void>;
    /**
     * Let the agent go, once the WASM client has closed its connection. An in-page agent ends
     * with its worker, and the store lock with it, so the tab that leads next can start its own;
     * the installed agent outlives every page, so there is nothing more to end.
     */
    close(): Promise<void>;
}

/**
 * The in-page agent's start-up configuration, sent to the worker as the first message.
 * Mirrors `AgentConfig` in citadel-internal-service-wasm-agent/src/config.rs; every field
 * is required there too.
 */
export interface InPageAgentConfig {
    /** Exactly three `host:port` STUN servers, as the installed agent's `--stun-servers`. */
    stun_servers: [string, string, string];
    /** Where the agent keeps accounts and its own records; see `probeAgentStore`. */
    backend: AgentStoreChoice;
    /** What the agent demands of a server's certificate. */
    server_certificate: 'required' | 'self_signed_accepted';
    /**
     * How long the agent waits for another one over the same store (a reloading tab's) to let
     * it go before it refuses to start beside it (`AgentStoreHeldError`).
     */
    store_lock_wait_ms: number;
    /** What this worker is for (citadel-internal-service docs/AGENT-HANDOVER.md). */
    role: AgentRole;
    /**
     * Who holds the agent's WebRTC objects for direct P2P. A worker has no RTCPeerConnection:
     * `page_host` has this page hold them (the transport's `rtcPageHost`); `none` keeps every
     * peer on the server relay.
     */
    webrtc: 'page_host' | 'none';
    /**
     * When a direct P2P route carries traffic: only once a sealed probe has round-tripped over
     * it; it is demoted to the relay (which re-sends whatever it had not delivered) when no
     * probe is answered for `probe_timeout_ms` or a message waits `ack_timeout_ms` for its ack.
     * `probe_interval_ms` must be below `probe_timeout_ms`.
     */
    direct_path: { probe_interval_ms: number; probe_timeout_ms: number; ack_timeout_ms: number };
    /**
     * The domain, with a leading dot, whose one-label hosts are hosted workspaces, as the
     * installed agent's `--tenant-host-suffix` (`.work.avarok.net`, `.staging.avarok.net`). The
     * page states its own deployment's; the agent refuses a malformed one and has no default.
     */
    tenant_host_suffix: string;
}

/**
 * Mirrors `AgentRole` in config.rs.
 * - `active`: the page's agent. Over a browser store it first takes the writer lease for
 *   `lease_ttl_ms`, and is refused (`AgentLeaseHeldError`) while the installed agent's is unexpired.
 * - `standby`: the store only, while the installed agent is the writer (`StandbyAgent`).
 */
export type AgentRole = { kind: 'active'; lease_ttl_ms: number } | { kind: 'standby' };

/**
 * Mirrors `AgentBackend` in config.rs. A browser store outlives the worker, so the agent keeps
 * its sessions in it and signs them in again on the next start; memory keeps nothing.
 */
export type AgentStoreChoice =
    | { kind: 'in_memory' }
    | { kind: 'opfs'; root: string }
    | { kind: 'indexeddb'; database: string };

/** What the transport needs of a Worker; a `Worker` satisfies it. */
export interface WorkerLike {
    postMessage(message: unknown, transfer: unknown[]): void;
    onmessage: ((event: { data: unknown }) => void) | null;
    onerror: ((event: { message?: string }) => void) | null;
    terminate(): void;
}

export type AgentTransportConfig =
    | { kind: 'loopback-websocket'; url: string }
    | LoopbackWebTransportConfig
    | {
          kind: 'worker';
          /** Constructs the dedicated worker that hosts the agent. */
          createWorker: () => WorkerLike;
          agent: InPageAgentConfig;
          /** How long the agent may take to report ready before start-up is abandoned. */
          readyTimeoutMs: number;
          /** The page's WebRTC host for the agent: required for `webrtc: 'page_host'`, null for `'none'`. */
          rtcPageHost: RtcPageHostDeps | null;
          /** The browser's network signals, forwarded to the agent: a worker cannot watch the network. */
          networkSignals: NetworkSignals;
          /** When an agent that has gone silent is asked, and when it is replaced. */
          liveness: AgentLivenessPolicy;
      };

export type WorkerTransportConfig = Extract<AgentTransportConfig, { kind: 'worker' }>;

/** Either transport, by kind. A page that must not load the worker's code up front builds the one it chose instead. */
export function createAgentTransport(config: AgentTransportConfig): AgentTransport {
    const kind: unknown = (config as { kind?: unknown } | null)?.kind;
    switch (kind) {
        case 'loopback-websocket':
            return createLoopbackTransport((config as Extract<AgentTransportConfig, { kind: 'loopback-websocket' }>).url);
        case 'loopback-webtransport':
            return createLoopbackWebTransport(config as LoopbackWebTransportConfig);
        case 'worker':
            return createWorkerTransport(config as WorkerTransportConfig);
        default:
            throw new Error(`agent transport kind must be 'loopback-websocket', 'loopback-webtransport' or 'worker' (got ${String(kind)})`);
    }
}
