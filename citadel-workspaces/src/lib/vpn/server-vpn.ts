/**
 * Whether this workspace's server has VPN at all, asked with `WorkspaceVpn::GetPolicy`, which every
 * server answers someone: one built before VPN cannot read the request and says so by name
 * (`older`); one built without it says `NotBuilt`, to those who manage the network; any other
 * answer, a permission refusal included, comes from a server that knows VPN. No answer is
 * `unanswered`, never "no servers". Pure over the port.
 */
import { VpnPolicyRefusedError, VpnUnknownToServerError, type VpnPolicyApi } from './advertise-port';
import { NO_SERVER_VPN_COPY } from './copy';

export type ServerVpn = 'asking' | 'known' | 'older' | 'not-built' | 'unanswered';

export async function askServerVpn(api: VpnPolicyApi): Promise<ServerVpn> {
  try {
    await api.read();
    return 'known';
  } catch (error: unknown) {
    if (error instanceof VpnUnknownToServerError) return 'older';
    if (error instanceof VpnPolicyRefusedError) return error.refusal === 'NotBuilt' ? 'not-built' : 'known';
    return 'unanswered';
  }
}

export interface ServerVpnReader {
  /** On a hosted workspace nobody in it can update the server; null while the address is not known. */
  hosted: boolean | null;
  managesNetwork: boolean;
}

/** What to say where the server has no VPN; null where it has, or has not said. */
export function noServerVpnSentence(server: ServerVpn, { hosted, managesNetwork }: ServerVpnReader): string | null {
  if (server !== 'older' && server !== 'not-built') return null;
  if (hosted === true) return NO_SERVER_VPN_COPY.hosted;
  if (hosted === null) return NO_SERVER_VPN_COPY.plain;
  if (!managesNetwork) return NO_SERVER_VPN_COPY.member;
  return server === 'older' ? NO_SERVER_VPN_COPY.updateIt : NO_SERVER_VPN_COPY.notBuilt;
}
