/**
 * Sends a ReceivedFileAction to the local agent and waits for its answer, by request id.
 * The request and the answer are agent-file-action.ts's; this is only the socket.
 */
import type { ReceivedFileActionKind } from 'citadel-internal-service-wasm-client';
import { websocketService } from '@/lib/websocket-service';
import { eventEmitter } from '@/lib/event-emitter';
import { TIMEOUT } from '@/lib/timeout-constants';
import { agentFileActionAnswer, agentFileActionRequest, type AgentFileAnswer, type AgentFileKey } from './agent-file-action';

export type AgentFileAction = (key: AgentFileKey, action: ReceivedFileActionKind) => Promise<AgentFileAnswer>;

export const askAgentFileAction: AgentFileAction = (key: AgentFileKey, action: ReceivedFileActionKind): Promise<AgentFileAnswer> => {
  const requestId: string = crypto.randomUUID();
  return new Promise<AgentFileAnswer>((resolve) => {
    const settle = (answer: AgentFileAnswer): void => {
      clearTimeout(timeout);
      eventEmitter.off('websocket-message', heard);
      resolve(answer);
    };
    const timeout: ReturnType<typeof setTimeout> = setTimeout((): void => settle({
      kind: 'refused', refusal: 'LaunchFailed',
      message: `your agent did not answer within ${TIMEOUT.AGENT_FILE_ACTION_MS / 1000} s (an agent older than this page cannot open files)`,
    }), TIMEOUT.AGENT_FILE_ACTION_MS);
    const heard = (message: unknown): void => {
      const answer: AgentFileAnswer | null = agentFileActionAnswer(message, requestId);
      if (answer !== null) settle(answer);
    };
    eventEmitter.on('websocket-message', heard);
    websocketService.sendMessage(agentFileActionRequest(requestId, key, action) as unknown as Record<string, unknown>).catch((error: unknown): void => {
      settle({ kind: 'refused', refusal: 'LaunchFailed', message: error instanceof Error ? error.message : String(error) });
    });
  });
};
