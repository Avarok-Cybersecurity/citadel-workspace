/**
 * VpnView as the agent sends it (generated types; agent types vpn.rs, vpn_status.rs), for tests.
 * Two workspace servers (agreed to) and one person (agreed to); the settings are
 * `VpnSettings::unchosen()`: off, automatic, all traffic, local network reachable, the kill switch on, Balanced.
 */
import type { VpnOfferedServer, VpnSettings, VpnStatus, VpnView } from 'citadel-internal-service-wasm-client';

export const SESSION: bigint = 1281805798482117626n;
export const FRANKFURT: VpnOfferedServer = { cid: 9001n, label: 'Frankfurt', region: 'Germany', source: 'Workspace', records: 'Counts', states: { on: false, days: 30 }, records_due: null, online: true, agreed: false, new_since_agreed: false };
export const LISBON: VpnOfferedServer = { cid: 9002n, label: 'Lisbon', region: null, source: 'Workspace', records: { Connections: { days: 7 } }, states: { on: true, days: 7 }, records_due: null, online: false, agreed: false, new_since_agreed: false };
export const MIRA: VpnOfferedServer = { cid: 9003n, label: 'Mira Okafor', region: null, source: 'Person', records: 'Counts', states: { on: false, days: 30 }, records_due: null, identity: 'ab12', online: true, agreed: true, new_since_agreed: false };

export const UNCHOSEN: VpnSettings = {
  enabled: false, server: 'Automatic', send_through: 'All', local_network: true, include_citadel: false, block_when_dropped: true,
  path: 'Automatic', profile: 'Balanced',
};

const IDLE: VpnStatus = { state: 'Off', server: null, resolvers: [] };

export function offView(over: Partial<VpnView> = {}): VpnView {
  return { cid: SESSION, request_id: null, settings: UNCHOSEN, records: { choice: 'ServerSetting', kept: null, waiting: false }, status: IDLE, support: 'Ready', offered: [FRANKFURT, LISBON, MIRA], workspace_agreed: true, families: null, turn_off_command: null, may_come_back: false, own_traffic: { can_include: true, address_seen: 'CitadelIsOutside' }, ...over };
}

export function connectedView(over: Partial<VpnStatus> = {}): VpnView {
  return offView({
    settings: { ...UNCHOSEN, enabled: true },
    families: 'Both',
    status: { state: 'Connected', server: FRANKFURT.cid, resolvers: ['9.9.9.9', '2620:fe::fe'], ...over },
  });
}
