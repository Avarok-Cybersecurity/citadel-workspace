/**
 * Asks the local agent which file transfers it holds, and waits for its answer by
 * request id. The request and the answer are agent-held.ts's; this is only the socket.
 */
import { websocketService } from '@/lib/websocket-service';
import { eventEmitter } from '@/lib/event-emitter';
import { TIMEOUT } from '@/lib/timeout-constants';
import { heldTransfersAnswer, heldTransfersRequest, type HeldAnswer } from './agent-held';

export type AskHeldTransfers = (cid: bigint) => Promise<HeldAnswer>;

export const askHeldTransfers: AskHeldTransfers = (cid: bigint): Promise<HeldAnswer> => {
  const requestId: string = crypto.randomUUID();
  return new Promise<HeldAnswer>((resolve) => {
    const settle = (answer: HeldAnswer): void => {
      clearTimeout(timeout);
      eventEmitter.off('websocket-message', heard);
      resolve(answer);
    };
    // An agent older than this page has no such request and never answers: no answer.
    const timeout: ReturnType<typeof setTimeout> = setTimeout(
      (): void => settle({ kind: 'failed', message: 'your agent did not say which transfers it holds' }),
      TIMEOUT.AGENT_FILE_ACTION_MS,
    );
    const heard = (message: unknown): void => {
      const answer: HeldAnswer | null = heldTransfersAnswer(message, requestId);
      if (answer !== null) settle(answer);
    };
    eventEmitter.on('websocket-message', heard);
    websocketService.sendMessage(heldTransfersRequest(requestId, cid) as unknown as Record<string, unknown>).catch((error: unknown): void => {
      settle({ kind: 'failed', message: error instanceof Error ? error.message : String(error) });
    });
  });
};
