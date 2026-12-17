/**
 * The I/O half of Settings → Network: a WorkspaceTurn request sent on one session, and that
 * session's answer picked out of the inbound stream.
 *
 * As with GetIceServers and the push requests (ice-servers/workspace-port.ts,
 * push/push-server-port.ts), the workspace protocol carries no request id, so an answer is
 * matched by the envelope's session cid and by being a WorkspaceTurn `Servers` or `Refused`
 * answer (`Relays` is the agent's, never this page's). This port sends one request at a time, so
 * the answer it hears is the answer to the request it sent. A `Servers` answer is always the
 * whole list, so even another tab's answer on the same session would carry the truth.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { extractWorkspaceResponse } from '@/lib/workspace-response-handler/message-extraction';
import { getVariant, narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import { LEADER_WIRE_EVENT } from '@/lib/websocket/leader-inbound-handler';
import type { WebSocketMessage } from '@/types/ws-message-types';
import type { WorkspaceProtocolRequest, WorkspaceProtocolResponse, WorkspaceTurnRequest, WorkspaceTurnServer, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import type { TurnServersApi } from './types';

/** The workspace server's half of the port; Test connection is the agent's (turn-test-port.ts). */
export type TurnServersCrud = Omit<TurnServersApi, 'test'>;

export type TurnWireRequest = Extract<WorkspaceProtocolRequest, { WorkspaceTurn: unknown }>;
type TurnAnswer = { kind: 'servers'; servers: WorkspaceTurnServer[] } | { kind: 'refused'; reason: string };

export interface TurnServersPortDeps {
  /** `websocketService.sendWorkspaceRequest`, with no wire request id. */
  send: (cid: bigint, request: TurnWireRequest) => Promise<void>;
  timeoutMs: number;
}

function envelopeCid(raw: unknown): bigint | null {
  const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
  if (!message) return null;
  const cid: unknown = getVariant(message, 'MessageNotification')?.cid;
  return typeof cid === 'bigint' ? cid : null;
}

/** A Servers or Refused answer, or null for any other workspace response. */
export function readTurnAnswer(response: WorkspaceProtocolResponse | null): TurnAnswer | null {
  if (response === null || typeof response !== 'object' || !('WorkspaceTurn' in response)) return null;
  const answer: Extract<WorkspaceProtocolResponse, { WorkspaceTurn: unknown }>['WorkspaceTurn'] = response.WorkspaceTurn;
  if ('Servers' in answer && Array.isArray(answer.Servers.servers)) return { kind: 'servers', servers: answer.Servers.servers };
  if ('Refused' in answer && typeof answer.Refused.reason === 'string') return { kind: 'refused', reason: answer.Refused.reason };
  return null;
}

function ask(cid: bigint, deps: TurnServersPortDeps, request: WorkspaceTurnRequest): Promise<WorkspaceTurnServer[]> {
  return new Promise<WorkspaceTurnServer[]>((resolve: (s: WorkspaceTurnServer[]) => void, reject: (e: Error) => void): void => {
    const cleanup = (): void => {
      clearTimeout(timer);
      eventEmitter.off('websocket-message', onMessage);
      eventEmitter.off(LEADER_WIRE_EVENT, onMessage);
    };
    const onMessage = (raw: unknown): void => {
      if (envelopeCid(raw) !== cid) return;
      const answer: TurnAnswer | null = readTurnAnswer(extractWorkspaceResponse(raw));
      if (answer === null) return;
      cleanup();
      if (answer.kind === 'servers') resolve(answer.servers); else reject(new Error(answer.reason));
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
      cleanup();
      reject(new Error(`The workspace server did not answer within ${deps.timeoutMs / 1000} s.`));
    }, deps.timeoutMs);
    // Subscribed before sending: a warm socket can answer in the same tick. Both buses: the
    // leader's wire hears a follower tab's session before routing.
    eventEmitter.on('websocket-message', onMessage);
    eventEmitter.on(LEADER_WIRE_EVENT, onMessage);
    deps.send(cid, { WorkspaceTurn: request }).catch((error: unknown): void => {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

export function turnServersPort(cid: bigint, deps: TurnServersPortDeps): TurnServersCrud {
  let queue: Promise<unknown> = Promise.resolve();
  // One at a time: the next request waits for the last one's answer or failure.
  const one = (request: WorkspaceTurnRequest): Promise<WorkspaceTurnServer[]> => {
    const next: Promise<WorkspaceTurnServer[]> = queue.then((): Promise<WorkspaceTurnServer[]> => ask(cid, deps, request));
    queue = next.catch((): void => undefined);
    return next;
  };
  return {
    list: (): Promise<WorkspaceTurnServer[]> => one('List'),
    add: (server: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]> => one({ Add: { server } }),
    update: (id: string, server: WorkspaceTurnServerDraft): Promise<WorkspaceTurnServer[]> => one({ Update: { id, server } }),
    remove: (id: string): Promise<WorkspaceTurnServer[]> => one({ Delete: { id } }),
  };
}
