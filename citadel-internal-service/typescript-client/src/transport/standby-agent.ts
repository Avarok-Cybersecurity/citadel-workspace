/**
 * The in-page agent as a standby (citadel-internal-service docs/AGENT-HANDOVER.md): its worker
 * holds the browser store while the installed agent is the writer, starts no node, and answers
 * only the handover requests. The installed agent's mirror lands here, so if it dies the active
 * in-page agent signs in from current records.
 */
import { parseAgentMessage, type PageToAgent } from './agent-envelope.js';
import type { InPageAgentConfig, WorkerLike } from './agent-transport.js';
import type { HandoverPort } from './handover.js';
import { AgentStoreHeldError } from './agent-errors.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';

type Pending = { resolve: (r: InternalServiceResponse) => void; reject: (e: Error) => void };

export class StandbyAgent implements HandoverPort {
    /** Answers arrive in the order asked: the standby answers one request at a time. */
    private readonly pending: Pending[] = [];
    private closedWith: string | null = null;

    private constructor(private readonly worker: WorkerLike) {}

    /** Starts the standby over `agent.backend`; rejects as the active agent's start does. */
    static start(
        createWorker: () => WorkerLike,
        agent: Omit<InPageAgentConfig, 'role'>,
        readyTimeoutMs: number,
    ): Promise<StandbyAgent> {
        if (agent.backend.kind === 'in_memory') {
            return Promise.reject(new Error('a standby keeps a browser store; memory has nothing to mirror into'));
        }
        const worker = createWorker();
        const standby = new StandbyAgent(worker);
        return new Promise<StandbyAgent>((resolve, reject) => {
            let ready = false;
            const fail = (reason: string, error?: Error) => {
                clearTimeout(timer);
                standby.close(reason);
                reject(error ?? new Error(`the standby failed to start: ${reason}`));
            };
            const timer = setTimeout(() => fail(`not ready within ${readyTimeoutMs} ms`), readyTimeoutMs);
            const end = (reason: string, error?: Error) => (ready ? standby.close(reason) : fail(reason, error));
            worker.onerror = (event) => end(`worker error: ${event.message ?? 'unknown'}`);
            worker.onmessage = (event) => {
                const message = parseAgentMessage(event.data);
                if (message === null) return end('the standby sent a message outside the envelope');
                switch (message.kind) {
                    case 'ready':
                        ready = true;
                        clearTimeout(timer);
                        return resolve(standby);
                    case 'handover': {
                        const next = standby.pending.shift();
                        if (next === undefined) return end('the standby answered nothing asked');
                        return next.resolve(message.response);
                    }
                    case 'store_held': {
                        const error = new AgentStoreHeldError(message.store);
                        return end(error.message, error);
                    }
                    case 'fatal':
                        return end(message.reason);
                    case 'frame':
                    case 'lease_held':
                        return end(`a standby sent '${message.kind}'`);
                }
            };
            const start: PageToAgent = { kind: 'start', config: { ...agent, role: { kind: 'standby' } } };
            worker.postMessage(start, []);
        });
    }

    request(request: InternalServiceRequest): Promise<InternalServiceResponse> {
        if (this.closedWith !== null) {
            return Promise.reject(new Error(`the standby is closed: ${this.closedWith}`));
        }
        return new Promise<InternalServiceResponse>((resolve, reject) => {
            this.pending.push({ resolve, reject });
            const message: PageToAgent = { kind: 'handover', request };
            this.worker.postMessage(message, []);
        });
    }

    /** Ends the worker and its Web Lock, so an active agent can take the store. */
    close(reason: string): void {
        if (this.closedWith !== null) return;
        this.closedWith = reason;
        this.worker.terminate();
        for (const waiting of this.pending.splice(0)) waiting.reject(new Error(`the standby closed: ${reason}`));
    }
}
