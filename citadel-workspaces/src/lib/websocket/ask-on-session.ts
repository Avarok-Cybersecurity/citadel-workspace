/**
 * One request to the workspace server on one session, and that session's answer picked out of the
 * inbound stream. The workspace protocol carries no request id a caller sees, so an answer is
 * matched by the envelope's session cid and by `read` recognising it; whoever asks sends one
 * request at a time, so the answer heard is the answer to the request sent.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { extractWorkspaceResponse } from '@/lib/workspace-response-handler/message-extraction';
import { getVariant, narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import { LEADER_WIRE_EVENT } from '@/lib/websocket/leader-inbound-handler';
import type { WebSocketMessage } from '@/types/ws-message-types';
import type { WorkspaceProtocolRequest, WorkspaceProtocolResponse } from 'citadel-workspace-client-ts';

export interface SessionAskDeps<Request extends WorkspaceProtocolRequest> {
  /** `websocketService.sendWorkspaceRequest`, with no wire request id. */
  send: (cid: bigint, request: Request) => Promise<void>;
  timeoutMs: number;
}

/** What `read` made of the answer: the value, or the refusal to reject with. */
export type SessionAnswer<T> = { value: T } | { refused: Error };

export function envelopeCid(raw: unknown): bigint | null {
  const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
  if (!message) return null;
  const cid: unknown = getVariant(message, 'MessageNotification')?.cid;
  return typeof cid === 'bigint' ? cid : null;
}

export function askOnSession<T, Request extends WorkspaceProtocolRequest>(
  cid: bigint,
  deps: SessionAskDeps<Request>,
  request: Request,
  read: (response: WorkspaceProtocolResponse | null) => SessionAnswer<T> | null,
): Promise<T> {
  return new Promise<T>((resolve: (value: T) => void, reject: (error: Error) => void): void => {
    const cleanup = (): void => {
      clearTimeout(timer);
      eventEmitter.off('websocket-message', onMessage);
      eventEmitter.off(LEADER_WIRE_EVENT, onMessage);
    };
    const onMessage = (raw: unknown): void => {
      if (envelopeCid(raw) !== cid) return;
      const answer: SessionAnswer<T> | null = read(extractWorkspaceResponse(raw));
      if (answer === null) return;
      cleanup();
      if ('value' in answer) resolve(answer.value); else reject(answer.refused);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
      cleanup();
      // Silence only: every refusal arrives as a typed answer.
      reject(new Error(`The workspace server did not answer within ${deps.timeoutMs / 1000} s.`));
    }, deps.timeoutMs);
    // Subscribed before sending: a warm socket can answer in the same tick. Both buses: the
    // leader's wire hears a follower tab's session before routing.
    eventEmitter.on('websocket-message', onMessage);
    eventEmitter.on(LEADER_WIRE_EVENT, onMessage);
    deps.send(cid, request).catch((error: unknown): void => {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

/** Runs what it is given one at a time: the next waits for the last one's answer or failure. */
export function oneAtATime(): <T>(run: () => Promise<T>) => Promise<T> {
  let queue: Promise<unknown> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const next: Promise<T> = queue.then(run);
    queue = next.catch((): void => undefined);
    return next;
  };
}
