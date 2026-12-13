/**
 * The agent and the page behind removeAccount (remove-account.ts): the existing claim, Deregister
 * and Disconnect requests, RemoveLocalAccount for the agent's own store, and the page's saved list.
 */
import { websocketService } from '@/lib/websocket-service';
import { connectionManager } from '@/lib/connection';
import { requestResponse, REQUEST_TIMED_OUT } from '@/lib/websocket/request-response';
import { claimSessionForThisTab } from '@/lib/sessions/claim-session';
import { forgetSession } from '@/lib/sessions/forgotten-sessions';
import { eventEmitter } from '@/lib/event-emitter';
import { debugLog } from '@/lib/debug-config';
import { signOutRefusal } from '@/components/orphan-session-disconnect';
import { deregisterFailureOutcome, type RemoveAccountIO, type ServerOutcome } from './remove-account';
import { ACCOUNT_REMOVED } from './account-events';

type Answer = Record<string, { request_id?: string | null; message?: string } | undefined>;
const bodyOf = (message: unknown): Answer => ((message as { Response?: Answer }).Response ?? message) as Answer;

function removeFromAgent(cid: bigint, timeoutMs: number): Promise<void> {
  const requestId: string = crypto.randomUUID();
  return requestResponse<true>({
    request: { RemoveLocalAccount: { request_id: requestId, cid } },
    requestId,
    sendRequest: (request: unknown): Promise<void> => websocketService.sendMessage(request as Record<string, unknown>),
    timeoutMs,
    operationName: 'RemoveLocalAccount',
    matcher: {
      matchSuccess: (message: Record<string, unknown>): true | undefined => (bodyOf(message).RemoveLocalAccountSuccess?.request_id === requestId ? true : undefined),
      matchFailure: (message: Record<string, unknown>): string | undefined => {
        const failure: Answer[string] = bodyOf(message).RemoveLocalAccountFailure;
        return failure?.request_id === requestId ? (failure.message ?? 'The agent could not remove the account') : undefined;
      },
    },
  }).then((): void => undefined);
}

async function deregister(cid: bigint, timeoutMs: number): Promise<Exclude<ServerOutcome, 'not-asked'>> {
  try {
    await websocketService.deregister(cid, timeoutMs);
    return 'deregistered';
  } catch (error: unknown) {
    const message: string = error instanceof Error ? error.message : String(error);
    return message.includes(REQUEST_TIMED_OUT) ? 'timed-out' : deregisterFailureOutcome(message);
  }
}

/** `localTimeoutMs`: how long the agent has to delete the account from its store. */
export function removeAccountIO(localTimeoutMs: number): RemoveAccountIO {
  return {
    claim: async (cid: bigint): Promise<string | null> => signOutRefusal(await claimSessionForThisTab(cid)),
    deregister,
    disconnect: (cid: bigint): Promise<void> => websocketService.disconnect(cid),
    removeFromAgent: (cid: bigint): Promise<void> => removeFromAgent(cid, localTimeoutMs),
    removeSavedRecord: (username: string, server: string): Promise<void> => connectionManager.removeSession(username, server),
    removed: (cid: bigint | null, username: string, server: string): void => {
      if (cid !== null) forgetSession(cid);
      eventEmitter.emit(ACCOUNT_REMOVED, { username, server });
    },
    log: (message: string, error: unknown): void => debugLog('RemoveAccount', message, error),
  };
}
