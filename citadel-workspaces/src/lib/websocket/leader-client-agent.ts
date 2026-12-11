/**
 * The agent the leader's client is bound to, as the client library's `HandoverPort`: asked
 * directly rather than through the request queue, which a handover holds.
 */
import type { HandoverPort, InternalServiceRequest, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { eventEmitter } from '../event-emitter';
import { LEADER_WIRE_EVENT } from './leader-inbound-handler';
import { CONNECTION_LOST } from './request-response';
import { onSocketLost } from './socket-loss';

/** One handover step's answer: an export of every account, or an import that writes them. */
const HANDOVER_STEP_MS: number = 30_000;

function requestIdOf(message: unknown): string | null {
  const body: unknown = typeof message === 'object' && message !== null ? Object.values(message)[0] : undefined;
  const id: unknown = typeof body === 'object' && body !== null ? (body as { request_id?: unknown }).request_id : undefined;
  return typeof id === 'string' ? id : null;
}

/**
 * The agent the leader's client is bound to when each request is made, asked directly rather
 * than through the request queue, which the handover holds. Answers are picked off the leader's
 * wire by `request_id`: the library mints ids no tab registered, so the router delivers them nowhere.
 */
export function leaderClientAgent(client: () => WorkspaceClient | null, stepMs: number = HANDOVER_STEP_MS): HandoverPort {
  return {
    request: (request: InternalServiceRequest): Promise<InternalServiceResponse> => new Promise<InternalServiceResponse>((resolve, reject): void => {
      const id: string | null = requestIdOf(request);
      const bound: WorkspaceClient | null = client();
      if (id === null || bound === null) {
        reject(new Error(id === null ? 'a handover request without a request_id' : `the handover's agent is not connected: ${CONNECTION_LOST}`));
        return;
      }
      const cleanup = (): void => { clearTimeout(timer); offWire(); offLost(); };
      const offWire: () => void = eventEmitter.on<InternalServiceResponse>(LEADER_WIRE_EVENT, (message: InternalServiceResponse): void => {
        if (requestIdOf(message) !== id) return;
        cleanup();
        resolve(message);
      });
      const offLost: () => void = onSocketLost((): void => { cleanup(); reject(new Error(`${Object.keys(request)[0]} failed: ${CONNECTION_LOST}`)); });
      const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
        cleanup();
        reject(new Error(`${Object.keys(request)[0]}: no answer within ${stepMs} ms`));
      }, stepMs);
      bound.sendDirectToInternalService(request).catch((error: unknown): void => { cleanup(); reject(error); });
    }),
  };
}

