/**
 * The ONE wiring file between the operator dashboard and what it talks to: this device's agent,
 * over the agent conversation sender (operator-port.ts).
 */
import { conversationSender, type RequestSender } from '@/lib/agent-conversations/sender';
import { TIMEOUT } from '@/lib/timeout-constants';
import { operatorAsker, type OperatorAsk, type OperatorStatsRequest } from './operator-port';

function sendToAgent(request: OperatorStatsRequest, requestId: string): Promise<void> {
  const send: RequestSender | null = conversationSender();
  if (send === null) return Promise.reject(new Error('the websocket service is not ready'));
  return send(request, requestId);
}

export const askOperator: OperatorAsk = operatorAsker({
  send: sendToAgent, timeoutMs: TIMEOUT.OPERATOR_STATS_MS, newRequestId: (): string => crypto.randomUUID(),
});
