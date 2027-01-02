/**
 * `MachineStats` to this device's agent, and its answer matched by the request id it echoes. A
 * refusal rejects with the agent's own sentence, like no answer at all: neither gives figures.
 */
import type { InternalServiceRequest, MachineStatsFailure, MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { answerTo } from '@/lib/agent-conversations/sender';
import { requestResponse } from '@/lib/websocket/request-response';

/** The agent on this device reads the figures in under a millisecond: one that has not answered by now will not. Here and not in TIMEOUT, which the landing page downloads. */
export const MACHINE_ANSWERS_WITHIN_MS: number = 5000;

export type MachineStatsRequest = Extract<InternalServiceRequest, { MachineStats: unknown }>;

export interface MachineAskDeps {
  readonly send: (request: MachineStatsRequest, requestId: string) => Promise<void>;
  readonly timeoutMs: number;
  readonly newRequestId: () => string;
}

export function machineAsker(deps: MachineAskDeps): () => Promise<MachineStatsResponse> {
  return (): Promise<MachineStatsResponse> => {
    const requestId: string = deps.newRequestId();
    const request: MachineStatsRequest = { MachineStats: { request_id: requestId } };
    return requestResponse<MachineStatsResponse>({
      request, requestId, timeoutMs: deps.timeoutMs, operationName: 'MachineStats',
      sendRequest: (): Promise<void> => deps.send(request, requestId),
      matcher: {
        matchSuccess: (m: Record<string, unknown>): MachineStatsResponse | undefined => answerTo(m, 'MachineStatsResponse', requestId) as MachineStatsResponse | undefined,
        matchFailure: (m: Record<string, unknown>): string | undefined => (answerTo(m, 'MachineStatsFailure', requestId) as MachineStatsFailure | undefined)?.message,
      },
    });
  };
}
