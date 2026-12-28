/** The one wiring file between the published page's screen and the workspace server. */
import { websocketService } from '@/lib/websocket-service';
import { TIMEOUT } from '@/lib/timeout-constants';
import { publishingPort, type PublishingWireRequest } from './publishing-port';
import type { PublishingApi } from './types';

export function publishingApi(sessionCid: bigint, nodeId: string): PublishingApi {
  return publishingPort(sessionCid, nodeId, {
    send: (cid: bigint, request: PublishingWireRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
    timeoutMs: TIMEOUT.SERVER_REQUEST_MS,
  });
}
