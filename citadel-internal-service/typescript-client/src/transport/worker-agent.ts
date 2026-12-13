/**
 * The in-page agent: wasm32 in a dedicated Worker this page owns, reached by postMessage.
 *
 * Start-up: the worker is created, sent `{kind:'start', config}`, and must answer
 * `{kind:'ready'}` within the configured bound, or a `{kind:'fatal'}` that fails start-up.
 * After that it carries frames until it reports fatal, errors, sends anything outside the
 * envelope, or stops answering (agent-liveness.ts), each of which closes the port and is
 * reported to the WASM client.
 */
import type {
    AgentFramePort,
    AgentTransport,
    InPageAgentConfig,
    WasmTransportBindings,
    WorkerLike,
    WorkerTransportConfig,
} from './agent-transport.js';
import { parseAgentMessage, type PageToAgent } from './agent-envelope.js';
import { RtcPageHost } from './rtc-page-host.js';
import type { RtcPageHostDeps } from './rtc-page-types.js';
import type { NetworkHintReason, NetworkSignals } from './network-signals.js';
import { AgentLeaseHeldError, AgentStoreHeldError } from './agent-errors.js';
import { AgentLiveness, checkedLivenessPolicy, type AgentLivenessPolicy } from './agent-liveness.js';

/** One live worker agent, as the frame duplex the WASM client attaches to. */
class WorkerFramePort implements AgentFramePort {
    private onFrame: ((frame: string) => void) | null = null;
    private onClose: ((reason: string) => void) | null = null;
    private readonly held: string[] = [];
    private closedWith: string | null = null;
    private readonly stopHints: () => void;
    private readonly liveness: AgentLiveness;
    /** The `request_id` of the question the liveness watch last asked: its answer is not the client's. */
    private question: string | null = null;

    constructor(
        private readonly worker: WorkerLike,
        private readonly rtcHost: RtcPageHost | null,
        signals: NetworkSignals,
        policy: AgentLivenessPolicy,
    ) {
        this.liveness = new AgentLiveness(policy, {
            ask: () => {
                // GetSessions: every agent answers it, from what it already holds.
                this.question = crypto.randomUUID();
                this.send(JSON.stringify({ Request: { GetSessions: { request_id: this.question } } }));
            },
            dead: (reason) => this.close(`the in-page agent stopped answering: ${reason}`),
            after: (ms, run) => {
                const timer = setTimeout(run, ms);
                return () => clearTimeout(timer);
            },
        });
        this.stopHints = signals.subscribe((reason: NetworkHintReason): void => {
            const hint: PageToAgent = { kind: 'network_hint', reason };
            this.worker.postMessage(hint, []);
            if (reason === 'shown') this.liveness.askNow();
        });
    }

    /** The agent is ready: from here on it has to answer. */
    watch(): void {
        this.liveness.start();
    }

    get closed(): boolean {
        return this.closedWith !== null;
    }

    send(frame: string): void {
        if (this.closedWith !== null) {
            throw new Error(`the in-page agent is closed: ${this.closedWith}`);
        }
        const message: PageToAgent = { kind: 'frame', data: frame };
        this.worker.postMessage(message, []);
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
        this.liveness.heard();
        if (this.question !== null && frame.includes(this.question)) {
            this.question = null;
            return;
        }
        if (this.onFrame) this.onFrame(frame);
        else this.held.push(frame);
    }

    close(reason: string): void {
        if (this.closedWith !== null) return;
        this.closedWith = reason;
        this.stopHints();
        this.liveness.stop();
        this.worker.terminate();
        this.rtcHost?.close();
        this.onClose?.(reason);
    }
}

export class WorkerAgentTransport implements AgentTransport {
    readonly kind = 'worker' as const;
    private port: WorkerFramePort | null = null;
    /** The agent being started for a reconnect: a second reconnect meanwhile waits for it rather than starting another. */
    private starting: Promise<WorkerFramePort> | null = null;

    constructor(
        private readonly createWorker: () => WorkerLike,
        private readonly agent: InPageAgentConfig,
        private readonly readyTimeoutMs: number,
        private readonly rtcPageHost: RtcPageHostDeps | null,
        private readonly networkSignals: NetworkSignals,
        private readonly liveness: AgentLivenessPolicy,
    ) {}

    async connect(wasm: WasmTransportBindings): Promise<void> {
        this.port = await this.start();
        await wasm.init_with_port(this.port);
    }

    /** The same agent while it lives (its sessions are in it); a fresh one once it has died. */
    async reconnect(wasm: WasmTransportBindings): Promise<void> {
        if (this.port === null || this.port.closed) {
            this.starting ??= this.start().finally(() => { this.starting = null; });
            this.port = await this.starting;
        }
        await wasm.restart_with_port(this.port);
    }

    /** Ends the worker; a later `reconnect` starts a fresh agent. */
    async close(): Promise<void> {
        this.port?.close('the page closed the in-page agent');
    }

    private start(): Promise<WorkerFramePort> {
        const worker = this.createWorker();
        // The agent's WebRTC bridge: this page holds its peer connections (rtc-page-host.ts).
        const deps = this.rtcPageHost;
        const bridge = deps === null ? null : deps.createMessageChannel();
        const host = deps === null || bridge === null
            ? null
            : new RtcPageHost(bridge.port1, (config) => deps.createPeerConnection(config));
        const port = new WorkerFramePort(worker, host, this.networkSignals, this.liveness);
        return new Promise<WorkerFramePort>((resolve, reject) => {
            let ready = false;
            const fail = (reason: string, error?: Error) => {
                clearTimeout(timer);
                port.close(reason);
                reject(error ?? new Error(`in-page agent failed to start: ${reason}`));
            };
            const timer = setTimeout(
                () => fail(`not ready within ${this.readyTimeoutMs} ms`),
                this.readyTimeoutMs,
            );
            worker.onerror = (event) => {
                const reason = `worker error: ${event.message ?? 'unknown'}`;
                if (ready) port.close(reason);
                else fail(reason);
            };
            worker.onmessage = (event) => {
                const message = parseAgentMessage(event.data);
                if (message === null) {
                    const reason = 'the agent sent a message outside the envelope';
                    if (ready) port.close(reason);
                    else fail(reason);
                } else if (message.kind === 'fatal') {
                    if (ready) port.close(message.reason);
                    else fail(message.reason);
                } else if (message.kind === 'store_held') {
                    const error = new AgentStoreHeldError(message.store);
                    if (ready) port.close(error.message);
                    else fail(error.message, error);
                } else if (message.kind === 'lease_held') {
                    const error = new AgentLeaseHeldError(message.reason);
                    if (ready) port.close(error.message);
                    else fail(error.message, error);
                } else if (message.kind === 'handover') {
                    const reason = 'an active agent answered as a standby';
                    if (ready) port.close(reason);
                    else fail(reason);
                } else if (message.kind === 'ready') {
                    ready = true;
                    clearTimeout(timer);
                    port.watch();
                    resolve(port);
                } else {
                    port.deliver(message.data);
                }
            };
            if (bridge === null) {
                const start: PageToAgent = { kind: 'start', config: this.agent };
                worker.postMessage(start, []);
            } else {
                const start: PageToAgent = { kind: 'start', config: this.agent, rtc_port: bridge.port2 };
                worker.postMessage(start, [bridge.port2]);
            }
        });
    }
}

/** The in-page agent's transport, its config checked first: every bound and the WebRTC host explicit (PCND). */
export function createWorkerTransport(worker: WorkerTransportConfig): AgentTransport {
    if (!Number.isFinite(worker.readyTimeoutMs) || worker.readyTimeoutMs <= 0) {
        throw new Error(`worker transport needs a positive, finite readyTimeoutMs (got ${worker.readyTimeoutMs})`);
    }
    const wantsHost = worker.agent?.webrtc === 'page_host';
    if (worker.agent?.webrtc !== 'page_host' && worker.agent?.webrtc !== 'none') {
        throw new Error(`worker transport needs agent.webrtc 'page_host' or 'none' (got ${String(worker.agent?.webrtc)})`);
    }
    if (wantsHost !== (worker.rtcPageHost !== null && worker.rtcPageHost !== undefined)) {
        throw new Error(wantsHost
            ? "agent.webrtc is 'page_host', so the transport needs an rtcPageHost"
            : "agent.webrtc is 'none', so rtcPageHost must be null");
    }
    if (typeof worker.networkSignals?.subscribe !== 'function') {
        throw new Error('worker transport needs networkSignals: the agent in a worker cannot watch the network itself');
    }
    return new WorkerAgentTransport(worker.createWorker, worker.agent, worker.readyTimeoutMs, worker.rtcPageHost, worker.networkSignals, checkedLivenessPolicy(worker.liveness));
}
