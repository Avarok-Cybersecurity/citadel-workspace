/**
 * The I/O half of the push requests: one request sent on one session, and that session's answer
 * picked out of the inbound stream. As with GetIceServers (ice-servers/workspace-port.ts), the
 * workspace protocol carries no request id, so an answer is matched by the envelope's session cid
 * and by being an answer to this request (server-answers.ts `answers`).
 */
import { eventEmitter } from '@/lib/event-emitter';
import { extractWorkspaceResponse } from '@/lib/workspace-response-handler/message-extraction';
import { getVariant, narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import { LEADER_WIRE_EVENT } from '@/lib/websocket/leader-inbound-handler';
import type { WebSocketMessage } from '@/types/ws-message-types';
import { answers, readPushAnswer, type PushAnswer, type PushRequest } from './server-answers';

export interface PushServerPort {
  ask(cid: bigint, request: PushRequest): Promise<PushAnswer>;
}

export interface PushServerDeps {
  /** `websocketService.sendWorkspaceRequest`, with no wire request id. */
  send: (cid: bigint, request: PushRequest) => Promise<void>;
  timeoutMs: number;
}

function envelopeCid(raw: unknown): bigint | null {
  const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
  if (!message) return null;
  const cid: unknown = getVariant(message, 'MessageNotification')?.cid;
  return typeof cid === 'bigint' ? cid : null;
}

export function workspacePushServerPort(deps: PushServerDeps): PushServerPort {
  return {
    ask(cid: bigint, request: PushRequest): Promise<PushAnswer> {
      return new Promise<PushAnswer>((resolve: (a: PushAnswer) => void, reject: (e: Error) => void): void => {
        const cleanup = (): void => {
          clearTimeout(timer);
          eventEmitter.off('websocket-message', onMessage);
          eventEmitter.off(LEADER_WIRE_EVENT, onMessage);
        };
        const onMessage = (raw: unknown): void => {
          if (envelopeCid(raw) !== cid) return;
          const answer: PushAnswer | null = readPushAnswer(extractWorkspaceResponse(raw));
          if (answer === null || !answers(request, answer)) return;
          cleanup();
          resolve(answer);
        };
        const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
          cleanup();
          reject(new Error(`push request: no answer within ${deps.timeoutMs}ms`));
        }, deps.timeoutMs);
        // Subscribed before sending: a warm socket can answer in the same tick.
        eventEmitter.on('websocket-message', onMessage);
        eventEmitter.on(LEADER_WIRE_EVENT, onMessage);
        deps.send(cid, request).catch((error: unknown): void => {
          cleanup();
          reject(error instanceof Error ? error : new Error(String(error)));
        });
      });
    },
  };
}
