/**
 * Test connection's I/O: TestTurnServer sent to this device's agent (not the workspace server),
 * and its answer, TurnTestResponse or TurnTestFailure, matched by the request id it echoes. Both
 * answers are request-id routed to the asking tab (they are not in routing-rules'
 * CID_ROUTED_NOTIFICATIONS, and need not be: each carries the asker's request_id).
 *
 * A refusal is an answer, not an error: it resolves with its typed reason so the page can say
 * what to do. Only no answer at all (timeout, lost connection, a send that failed) rejects.
 */
import type { InternalServiceRequest, TurnTestFailure, TurnTestResponse } from 'citadel-internal-service-wasm-client';
import { answerTo } from '@/lib/agent-conversations/sender';
import { requestResponse } from '@/lib/websocket/request-response';
import type { TurnTestOutcome } from './types';

export type TurnTestRequest = Extract<InternalServiceRequest, { TestTurnServer: unknown }>;

export interface TurnTestPortDeps {
  /** The agent conversation sender (agent-conversations/sender.ts), with the request's id. */
  send: (request: TurnTestRequest, requestId: string) => Promise<void>;
  timeoutMs: number;
  newRequestId: () => string;
}

function outcomeOf(message: Record<string, unknown>, requestId: string): TurnTestOutcome | undefined {
  const report: Record<string, unknown> | undefined = answerTo(message, 'TurnTestResponse', requestId);
  if (report !== undefined) return { kind: 'report', report: report as TurnTestResponse };
  const failure: Record<string, unknown> | undefined = answerTo(message, 'TurnTestFailure', requestId);
  if (failure !== undefined) return { kind: 'refused', refusal: (failure as TurnTestFailure).refusal };
  return undefined;
}

/** Tests one saved server of `cid`'s workspace. */
export function turnTester(cid: bigint, deps: TurnTestPortDeps): (serverId: string) => Promise<TurnTestOutcome> {
  return (serverId: string): Promise<TurnTestOutcome> => {
    const requestId: string = deps.newRequestId();
    const request: TurnTestRequest = { TestTurnServer: { request_id: requestId, cid, server_id: serverId } };
    return requestResponse<TurnTestOutcome>({
      request, requestId, timeoutMs: deps.timeoutMs, operationName: 'TestTurnServer',
      sendRequest: (): Promise<void> => deps.send(request, requestId),
      matcher: {
        matchSuccess: (m: Record<string, unknown>): TurnTestOutcome | undefined => outcomeOf(m, requestId),
        // Both of the agent's answers resolve; nothing it sends is a bare failure.
        matchFailure: (): undefined => undefined,
      },
    });
  };
}
