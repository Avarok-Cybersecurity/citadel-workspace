/**
 * The postMessage envelope between the page and the in-page agent's worker. Mirrors
 * `envelope.rs` in citadel-internal-service-wasm-agent; a frame's `data` is the same
 * InternalServicePayload JSON a loopback WebSocket carries as a text message.
 */
import type { InPageAgentConfig } from './agent-transport.js';
import type { InternalServiceRequest } from '../types/InternalServiceRequest.js';
import type { InternalServiceResponse } from '../types/InternalServiceResponse.js';
import type { NetworkHintReason } from './network-signals.js';

export type PageToAgent =
    /** `rtc_port` (a transferred MessagePort) exactly when `config.webrtc` is `page_host`. */
    | { kind: 'start'; config: InPageAgentConfig; rtc_port?: unknown }
    | { kind: 'frame'; data: string }
    /** To a standby only: one handover request as a structured-cloned object (BigInt, Uint8Array). */
    | { kind: 'handover'; request: InternalServiceRequest }
    /** What the browser knows of a network change, which the worker cannot watch for itself. */
    | { kind: 'network_hint'; reason: NetworkHintReason };

export type AgentToPage =
    | { kind: 'ready' }
    | { kind: 'frame'; data: string }
    | { kind: 'fatal'; reason: string }
    /** Another agent in this origin holds the store; this one never started. */
    | { kind: 'store_held'; store: string }
    /** The installed agent holds an unexpired writer lease; this active agent never started. */
    | { kind: 'lease_held'; reason: string }
    /** A standby's answer to `handover`. */
    | { kind: 'handover'; response: InternalServiceResponse };

/** `message` as an AgentToPage, or `null` when it is not one. */
export function parseAgentMessage(message: unknown): AgentToPage | null {
    if (typeof message !== 'object' || message === null) return null;
    const m = message as Record<string, unknown>;
    switch (m.kind) {
        case 'ready':
            return { kind: 'ready' };
        case 'frame':
            return typeof m.data === 'string' ? { kind: 'frame', data: m.data } : null;
        case 'fatal':
            return typeof m.reason === 'string' ? { kind: 'fatal', reason: m.reason } : null;
        case 'store_held':
            return typeof m.store === 'string' ? { kind: 'store_held', store: m.store } : null;
        case 'lease_held':
            return typeof m.reason === 'string' ? { kind: 'lease_held', reason: m.reason } : null;
        case 'handover':
            return typeof m.response === 'object' && m.response !== null
                ? { kind: 'handover', response: m.response as InternalServiceResponse }
                : null;
        default:
            return null;
    }
}
