/**
 * The ONE wiring file between Settings → Network and what it talks to: the workspace server's
 * WorkspaceTurn requests (turn-servers-port.ts) over this tab's WebSocket service, and Test
 * connection (turn-test-port.ts) over the agent conversation sender.
 */
import { websocketService } from '@/lib/websocket-service';
import { conversationSender, type RequestSender } from '@/lib/agent-conversations/sender';
import { TIMEOUT } from '@/lib/timeout-constants';
import { turnServersPort, type TurnWireRequest } from './turn-servers-port';
import { turnTester, type TurnTestRequest } from './turn-test-port';
import type { TurnServersApi } from './types';

function sendToAgent(request: TurnTestRequest, requestId: string): Promise<void> {
  const send: RequestSender | null = conversationSender();
  if (send === null) return Promise.reject(new Error('the websocket service is not ready'));
  return send(request, requestId);
}

export function workspaceTurnServersApi(sessionCid: bigint): TurnServersApi {
  return {
    ...turnServersPort(sessionCid, {
      send: (cid: bigint, request: TurnWireRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
      timeoutMs: TIMEOUT.SERVER_REQUEST_MS,
    }),
    test: turnTester(sessionCid, { send: sendToAgent, timeoutMs: TIMEOUT.TURN_TEST_REQUEST_MS, newRequestId: (): string => crypto.randomUUID() }),
  };
}
