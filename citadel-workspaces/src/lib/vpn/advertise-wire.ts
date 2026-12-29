/** The one wiring file between the admins' VPN servers card and this tab's WebSocket service. */
import { websocketService } from '@/lib/websocket-service';
import { TIMEOUT } from '@/lib/timeout-constants';
import { vpnPolicyPort, type VpnPolicyApi, type VpnWireRequest } from './advertise-port';

export function workspaceVpnPolicyApi(sessionCid: bigint): VpnPolicyApi {
  return vpnPolicyPort(sessionCid, {
    send: (cid: bigint, request: VpnWireRequest): Promise<void> => websocketService.sendWorkspaceRequest(cid, request, null),
    timeoutMs: TIMEOUT.SERVER_REQUEST_MS,
  });
}
