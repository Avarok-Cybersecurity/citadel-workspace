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
import { askOnSession, oneAtATime, type SessionAnswer, type SessionAskDeps } from '@/lib/websocket/ask-on-session';
import type { WorkspaceProtocolRequest, WorkspaceProtocolResponse, WorkspaceTurnRefusal, WorkspaceTurnRequest, WorkspaceTurnServerDraft } from 'citadel-workspace-client-ts';
import { TurnRefusedError } from './refusal';
import type { TurnServersAnswer, TurnServersApi } from './types';

/** The workspace server's half of the port; Test connection is the agent's (turn-test-port.ts). */
export type TurnServersCrud = Omit<TurnServersApi, 'test'>;

export type TurnWireRequest = Extract<WorkspaceProtocolRequest, { WorkspaceTurn: unknown }>;
type TurnAnswer = { kind: 'servers'; answer: TurnServersAnswer } | { kind: 'refused'; refusal: WorkspaceTurnRefusal; reason: string };

export type TurnServersPortDeps = SessionAskDeps<TurnWireRequest>;

/** A Servers or Refused answer, or null for any other workspace response. */
export function readTurnAnswer(response: WorkspaceProtocolResponse | null): TurnAnswer | null {
  if (response === null || typeof response !== 'object' || !('WorkspaceTurn' in response)) return null;
  const answer: Extract<WorkspaceProtocolResponse, { WorkspaceTurn: unknown }>['WorkspaceTurn'] = response.WorkspaceTurn;
  if ('Servers' in answer && Array.isArray(answer.Servers.servers) && typeof answer.Servers.limits === 'object' && answer.Servers.limits !== null) {
    return { kind: 'servers', answer: { servers: answer.Servers.servers, limits: answer.Servers.limits } };
  }
  if ('Refused' in answer && typeof answer.Refused.reason === 'string' && typeof answer.Refused.refusal === 'string') {
    return { kind: 'refused', refusal: answer.Refused.refusal, reason: answer.Refused.reason };
  }
  return null;
}

function settled(response: WorkspaceProtocolResponse | null): SessionAnswer<TurnServersAnswer> | null {
  const answer: TurnAnswer | null = readTurnAnswer(response);
  if (answer === null) return null;
  return answer.kind === 'servers' ? { value: answer.answer } : { refused: new TurnRefusedError(answer.refusal, answer.reason) };
}

export function turnServersPort(cid: bigint, deps: TurnServersPortDeps): TurnServersCrud {
  const queued: ReturnType<typeof oneAtATime> = oneAtATime();
  const one = (request: WorkspaceTurnRequest): Promise<TurnServersAnswer> =>
    queued((): Promise<TurnServersAnswer> => askOnSession(cid, deps, { WorkspaceTurn: request }, settled));
  return {
    list: (): Promise<TurnServersAnswer> => one('List'),
    add: (server: WorkspaceTurnServerDraft): Promise<TurnServersAnswer> => one({ Add: { server } }),
    update: (id: string, server: WorkspaceTurnServerDraft): Promise<TurnServersAnswer> => one({ Update: { id, server } }),
    remove: (id: string): Promise<TurnServersAnswer> => one({ Delete: { id } }),
  };
}
