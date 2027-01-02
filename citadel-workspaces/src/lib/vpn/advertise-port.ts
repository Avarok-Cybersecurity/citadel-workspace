/**
 * The I/O half of the admins' VPN servers card: a WorkspaceVpn request sent on this tab's session,
 * and that session's answer picked out of the inbound stream. As turn-servers-port.ts explains,
 * the workspace protocol carries no request id: an answer is matched by the envelope's session cid
 * and by being a WorkspaceVpn answer, one request at a time. A `Policy` answer is always whole.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { extractWorkspaceResponse } from '@/lib/workspace-response-handler/message-extraction';
import { getVariant, narrowWebSocketMessage } from '@/lib/ws-message-boundary';
import { LEADER_WIRE_EVENT } from '@/lib/websocket/leader-inbound-handler';
import type { WebSocketMessage } from '@/types/ws-message-types';
import type { VpnAdvertisePolicy, WorkspaceProtocolRequest, WorkspaceProtocolResponse, WorkspaceVpnRefusal, WorkspaceVpnRequest, WorkspaceVpnResponse } from 'citadel-workspace-client-ts';

export type VpnPolicyAnswer = Extract<WorkspaceVpnResponse, { Policy: unknown }>['Policy'];
export type VpnWireRequest = Extract<WorkspaceProtocolRequest, { WorkspaceVpn: unknown }>;

export class VpnPolicyRefusedError extends Error {
  constructor(readonly refusal: WorkspaceVpnRefusal, reason: string) { super(reason); this.name = 'VpnPolicyRefusedError'; }
}

/** A server from before VPN cannot read the request: its frame decoder names the variant, whoever asked. */
export class VpnUnknownToServerError extends Error {
  constructor(said: string) { super(said); this.name = 'VpnUnknownToServerError'; }
}
const UNKNOWN_REQUEST: RegExp = /unknown variant `WorkspaceVpn`/;

export interface VpnPolicyApi {
  read: () => Promise<VpnPolicyAnswer>;
  save: (policy: VpnAdvertisePolicy) => Promise<VpnPolicyAnswer>;
  /** Whether servers that follow the workspace keep connection records: never saved with the policy. */
  keepRecords: (on: boolean) => Promise<VpnPolicyAnswer>;
}

export interface VpnPolicyPortDeps {
  send: (cid: bigint, request: VpnWireRequest) => Promise<void>;
  timeoutMs: number;
}

function envelopeCid(raw: unknown): bigint | null {
  const message: WebSocketMessage | null = narrowWebSocketMessage(raw);
  const cid: unknown = message === null ? undefined : getVariant(message, 'MessageNotification')?.cid;
  return typeof cid === 'bigint' ? cid : null;
}

/** A Policy or Refused answer, or null for any other workspace response. */
export function readVpnPolicyAnswer(response: WorkspaceProtocolResponse | null): WorkspaceVpnResponse | null {
  if (response === null || typeof response !== 'object' || !('WorkspaceVpn' in response)) return null;
  const answer: WorkspaceVpnResponse = response.WorkspaceVpn;
  if ('Policy' in answer && Array.isArray(answer.Policy.candidates) && Array.isArray(answer.Policy.policy?.advertised)) return answer;
  if ('Refused' in answer && typeof answer.Refused.refusal === 'string' && typeof answer.Refused.reason === 'string') return answer;
  return null;
}

/** What an older server said of the request, or null for any other response: its error names no session's request but this one. */
function unknownToServer(response: WorkspaceProtocolResponse | null): string | null {
  if (response === null || typeof response !== 'object' || !('Error' in response)) return null;
  return typeof response.Error === 'string' && UNKNOWN_REQUEST.test(response.Error) ? response.Error : null;
}

function ask(cid: bigint, deps: VpnPolicyPortDeps, request: WorkspaceVpnRequest): Promise<VpnPolicyAnswer> {
  return new Promise<VpnPolicyAnswer>((resolve: (a: VpnPolicyAnswer) => void, reject: (e: Error) => void): void => {
    const cleanup = (): void => {
      clearTimeout(timer);
      eventEmitter.off('websocket-message', onMessage);
      eventEmitter.off(LEADER_WIRE_EVENT, onMessage);
    };
    const onMessage = (raw: unknown): void => {
      if (envelopeCid(raw) !== cid) return;
      const response: WorkspaceProtocolResponse | null = extractWorkspaceResponse(raw);
      const older: string | null = unknownToServer(response);
      if (older !== null) {
        cleanup();
        reject(new VpnUnknownToServerError(older));
        return;
      }
      const answer: WorkspaceVpnResponse | null = readVpnPolicyAnswer(response);
      // What a sharing card starts from answers another question.
      if (answer === null || 'LendingStart' in answer) return;
      cleanup();
      if ('Policy' in answer) resolve(answer.Policy); else reject(new VpnPolicyRefusedError(answer.Refused.refusal, answer.Refused.reason));
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => {
      cleanup();
      reject(new Error(`The workspace server did not answer within ${deps.timeoutMs / 1000} s.`));
    }, deps.timeoutMs);
    // Subscribed before sending, on both buses, as the TURN port is.
    eventEmitter.on('websocket-message', onMessage);
    eventEmitter.on(LEADER_WIRE_EVENT, onMessage);
    deps.send(cid, { WorkspaceVpn: request }).catch((error: unknown): void => {
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
  });
}

export function vpnPolicyPort(cid: bigint, deps: VpnPolicyPortDeps): VpnPolicyApi {
  let queue: Promise<unknown> = Promise.resolve();
  const one = (request: WorkspaceVpnRequest): Promise<VpnPolicyAnswer> => {
    const next: Promise<VpnPolicyAnswer> = queue.then((): Promise<VpnPolicyAnswer> => ask(cid, deps, request));
    queue = next.catch((): void => undefined);
    return next;
  };
  return {
    read: (): Promise<VpnPolicyAnswer> => one('GetPolicy'),
    save: (policy: VpnAdvertisePolicy): Promise<VpnPolicyAnswer> => one({ SetPolicy: { policy } }),
    keepRecords: (on: boolean): Promise<VpnPolicyAnswer> => one({ SetRecordsDefault: { on } }),
  };
}
