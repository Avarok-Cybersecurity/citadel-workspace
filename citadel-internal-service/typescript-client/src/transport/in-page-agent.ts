/**
 * The in-page agent, ready to wire: `createInPageAgent` chooses its browser store
 * (`probeAgentStore`), sets how long it waits for a reloading tab's agent to let the store go,
 * and returns what the worker transport needs, plus a standby over the same store for handover.
 * The onboarding selector only passes it to `createAgentTransport` (`{ kind: 'worker', ...agent }`).
 */
import type { InPageAgentConfig, WorkerLike } from './agent-transport.js';
import { agentStoreExists, probeAgentStore, type IndexedDbSurface, type StorageProbeSurface } from './agent-store.js';
import type { RtcPageHostDeps } from './rtc-page-types.js';
import type { NetworkSignals } from './network-signals.js';
import { StandbyAgent } from './standby-agent.js';
import type { AgentLivenessPolicy } from './agent-liveness.js';

/**
 * How long a starting agent waits for another over the same store to let it go. A reload ends
 * the old worker, and its Web Lock with it, within milliseconds; a second tab over a held store
 * waits this long before it is refused (`AgentStoreHeldError`) and follows the tab that holds it.
 * Long enough for a slow reload, short enough that a second tab is not left blank.
 */
export const IN_PAGE_STORE_LOCK_WAIT_MS = 3_000;

export interface InPageAgentSettings {
    /** Constructs the dedicated worker that hosts the agent: the build's worker bundle. */
    readonly createWorker: () => WorkerLike;
    /** The store's name (OPFS directory or IndexedDB database): 1-64 of A-Z a-z 0-9 - _. */
    readonly storeName: string;
    /**
     * A browser that can keep neither OPFS nor IndexedDB: run an agent that forgets every account
     * at reload, or refuse (`NoDurableAgentStoreError`) so the page can say why instead.
     */
    readonly withoutDurableStore: 'run_in_memory' | 'refuse';
    /** Exactly three `host:port` STUN servers, as the installed agent's `--stun-servers`. */
    readonly stunServers: readonly [string, string, string];
    readonly serverCertificate: 'required' | 'self_signed_accepted';
    /** `.<tenant domain>` of the deployment serving this page: the agent's `tenant_host_suffix`. */
    readonly tenantHostSuffix: string;
    /** How long the agent may take to report ready before its start is abandoned. */
    readonly readyTimeoutMs: number;
    /**
     * How long the in-page agent's writer lease lasts. The installed agent's lease is renewed by
     * the page's mirror (`mirrorInstalledAgent`), which must run more often than this.
     */
    readonly leaseTtlMs: number;
    /**
     * The page's WebRTC host (`{ createPeerConnection, createMessageChannel }` over this page's
     * `RTCPeerConnection` and `MessageChannel`): a worker has no RTCPeerConnection, so peers go
     * direct only through it. `null` keeps every peer on the server relay.
     */
    readonly rtcPageHost: RtcPageHostDeps | null;
    /** The browser's network signals (`browserNetworkSignals`), forwarded to the agent's network watch. */
    readonly networkSignals: NetworkSignals;
    /** When an agent that has gone silent is asked, and when it is replaced (agent-liveness.ts). */
    readonly liveness: AgentLivenessPolicy;
    /**
     * When a direct P2P route carries traffic: once a sealed probe has round-tripped, sent every
     * `probeIntervalMs`; it is demoted to the relay when no probe is answered for `probeTimeoutMs`
     * or a message waits `ackTimeoutMs` for its ack. The agent refuses an interval not below the
     * timeout.
     */
    readonly directPathPolicy: { readonly probeIntervalMs: number; readonly probeTimeoutMs: number; readonly ackTimeoutMs: number };
    /** `navigator.storage` and `indexedDB`, read for the probe only. */
    readonly browser: { readonly storage: StorageProbeSurface | undefined; readonly indexedDb: IndexedDbSurface };
}

/** The worker transport's provision (`kind: 'worker'` without the kind), and a standby. */
export interface InPageAgent {
    readonly createWorker: () => WorkerLike;
    readonly agent: InPageAgentConfig;
    readonly readyTimeoutMs: number;
    /** The page host `agent.webrtc` asks for, or null: `createAgentTransport` needs exactly this. */
    readonly rtcPageHost: RtcPageHostDeps | null;
    readonly networkSignals: NetworkSignals;
    readonly liveness: AgentLivenessPolicy;
    /** False when the agent runs in memory: nothing survives a reload, and no standby exists. */
    readonly durable: boolean;
    /** Whether an agent of this browser ever kept accounts in the store: false costs no start. */
    everUsed(): Promise<boolean>;
    /** Starts a standby over the same store, while the installed agent is the writer. */
    startStandby(): Promise<StandbyAgent>;
}

export class NoDurableAgentStoreError extends Error {
    constructor() {
        super('This browser can keep neither an Origin Private File System nor an IndexedDB store, so the in-page agent would forget every account when the page reloads.');
        this.name = 'NoDurableAgentStoreError';
    }
}

function positive(name: string, value: number): number {
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${name} must be a positive, finite number (got ${value})`);
    return value;
}

export async function createInPageAgent(settings: InPageAgentSettings): Promise<InPageAgent> {
    const readyTimeoutMs = positive('readyTimeoutMs', settings.readyTimeoutMs);
    const leaseTtlMs = positive('leaseTtlMs', settings.leaseTtlMs);
    const { probeIntervalMs, probeTimeoutMs, ackTimeoutMs } = settings.directPathPolicy;
    const direct_path = {
        probe_interval_ms: positive('probeIntervalMs', probeIntervalMs),
        probe_timeout_ms: positive('probeTimeoutMs', probeTimeoutMs),
        ack_timeout_ms: positive('ackTimeoutMs', ackTimeoutMs),
    };
    const store = await probeAgentStore(settings.browser.storage, settings.browser.indexedDb, settings.storeName);
    if (store === null && settings.withoutDurableStore === 'refuse') throw new NoDurableAgentStoreError();
    const base: Omit<InPageAgentConfig, 'role'> = {
        stun_servers: [settings.stunServers[0], settings.stunServers[1], settings.stunServers[2]],
        backend: store ?? { kind: 'in_memory' },
        server_certificate: settings.serverCertificate,
        store_lock_wait_ms: IN_PAGE_STORE_LOCK_WAIT_MS,
        webrtc: settings.rtcPageHost === null ? 'none' : 'page_host',
        direct_path,
        tenant_host_suffix: settings.tenantHostSuffix,
    };
    return {
        createWorker: settings.createWorker,
        agent: { ...base, role: { kind: 'active', lease_ttl_ms: leaseTtlMs } },
        readyTimeoutMs,
        rtcPageHost: settings.rtcPageHost,
        networkSignals: settings.networkSignals,
        liveness: settings.liveness,
        durable: store !== null,
        everUsed: () => agentStoreExists(base.backend, settings.browser.storage, settings.browser.indexedDb),
        startStandby: () => StandbyAgent.start(settings.createWorker, base, readyTimeoutMs),
    };
}
