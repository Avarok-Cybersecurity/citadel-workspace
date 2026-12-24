/**
 * VpnView as the agent sends it (generated types; agent types vpn.rs, vpn_status.rs), for tests.
 * Two workspace servers and one person; the settings are `VpnSettings::unchosen()`: off, automatic,
 * all traffic, local network reachable, the kill switch on, Balanced.
 */
import type { VpnOfferedServer, VpnSettings, VpnStatus, VpnView } from 'citadel-internal-service-wasm-client';

export const SESSION: bigint = 1281805798482117626n;
export const FRANKFURT: VpnOfferedServer = { cid: 9001n, label: 'Frankfurt', region: 'Germany', source: 'Workspace', records: 'Counts', online: true };
export const LISBON: VpnOfferedServer = { cid: 9002n, label: 'Lisbon', region: null, source: 'Workspace', records: { Connections: { days: 7 } }, online: false };
export const MIRA: VpnOfferedServer = { cid: 9003n, label: 'Mira Okafor', region: null, source: 'Person', records: 'Counts', online: true };

export const UNCHOSEN: VpnSettings = {
  enabled: false, server: 'Automatic', send_through: 'All', local_network: true, block_when_dropped: true,
  path: 'Automatic', profile: 'Balanced', consents: { workspaces: [], people: [] },
};

const IDLE: VpnStatus = { state: 'Off', server: null, relay: null, rtt_ms: null, sent_bps: 0n, received_bps: 0n, resolvers: [] };

export function offView(over: Partial<VpnView> = {}): VpnView {
  return { cid: SESSION, request_id: null, settings: UNCHOSEN, status: IDLE, support: 'Ready', offered: [FRANKFURT, LISBON, MIRA], ...over };
}

export function connectedView(over: Partial<VpnStatus> = {}): VpnView {
  return offView({
    settings: { ...UNCHOSEN, enabled: true, consents: { workspaces: [[1, 2, 3]], people: [] } },
    status: { state: 'Connected', server: FRANKFURT.cid, relay: null, rtt_ms: 23, sent_bps: 1_200_000n, received_bps: 18_400_000n, resolvers: ['9.9.9.9', '2620:fe::fe'], ...over },
  });
}
