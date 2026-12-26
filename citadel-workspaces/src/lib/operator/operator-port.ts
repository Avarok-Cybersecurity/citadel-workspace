/**
 * The operator dashboard's I/O: OperatorStats sent to this device's agent, and its answer,
 * OperatorStatsResponse or OperatorStatsFailure, matched by the request id it echoes. The agent
 * holds the operator key and signs; this page only ever sees the control plane's status and body.
 *
 * A refusal is an answer, not an error: it resolves with its typed reason. Only no answer at all
 * (timeout, lost connection, a send that failed) rejects.
 */
import type {
  InternalServiceRequest, OperatorStatsAction, OperatorStatsFailure, OperatorStatsRefusal, OperatorStatsResponse,
} from 'citadel-internal-service-wasm-client';
import { answerTo } from '@/lib/agent-conversations/sender';
import { requestResponse } from '@/lib/websocket/request-response';

export type OperatorStatsRequest = Extract<InternalServiceRequest, { OperatorStats: unknown }>;

export type OperatorOutcome =
  | { readonly kind: 'answer'; readonly status: number; readonly body: string }
  | { readonly kind: 'refused'; readonly refusal: OperatorStatsRefusal };

export interface OperatorPortDeps {
  /** The agent conversation sender (agent-conversations/sender.ts), with the request's id. */
  send: (request: OperatorStatsRequest, requestId: string) => Promise<void>;
  timeoutMs: number;
  newRequestId: () => string;
}

export type OperatorAsk = (action: OperatorStatsAction) => Promise<OperatorOutcome>;

function outcomeOf(message: Record<string, unknown>, requestId: string): OperatorOutcome | undefined {
  const answer: Record<string, unknown> | undefined = answerTo(message, 'OperatorStatsResponse', requestId);
  if (answer !== undefined) {
    const { status, body } = answer as OperatorStatsResponse;
    return { kind: 'answer', status, body };
  }
  const failure: Record<string, unknown> | undefined = answerTo(message, 'OperatorStatsFailure', requestId);
  if (failure !== undefined) return { kind: 'refused', refusal: (failure as OperatorStatsFailure).refusal };
  return undefined;
}

export function operatorAsker(deps: OperatorPortDeps): OperatorAsk {
  return (action: OperatorStatsAction): Promise<OperatorOutcome> => {
    const requestId: string = deps.newRequestId();
    const request: OperatorStatsRequest = { OperatorStats: { request_id: requestId, action } };
    return requestResponse<OperatorOutcome>({
      request, requestId, timeoutMs: deps.timeoutMs, operationName: 'OperatorStats',
      sendRequest: (): Promise<void> => deps.send(request, requestId),
      matcher: {
        matchSuccess: (m: Record<string, unknown>): OperatorOutcome | undefined => outcomeOf(m, requestId),
        // Both of the agent's answers resolve; nothing it sends is a bare failure.
        matchFailure: (): undefined => undefined,
      },
    });
  };
}
