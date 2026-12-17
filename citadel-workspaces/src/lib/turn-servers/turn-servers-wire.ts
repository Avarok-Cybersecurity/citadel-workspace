/**
 * The ONE wiring file between Settings → Network and the workspace server's WorkspaceTurn
 * requests: the port (turn-servers-port.ts) over this tab's WebSocket service.
 */
import { websocketService } from '@/lib/websocket-service';
import { TIMEOUT } from '@/lib/timeout-constants';
import { turnServersPort, type TurnWireRequest } from './turn-servers-port';
import type { TurnServersApi } from './types';

export function workspaceTurnServersApi(sessionCid: bigint): TurnServersApi {
  return turnServersPort(sessionCid, {
    send: (cid: bigint, request: TurnWireRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
    timeoutMs: TIMEOUT.SERVER_REQUEST_MS,
  });
}
