/**
 * Settings → VPN as the app draws it: the real panel, its requests and its answers, with the agent's
 * side of the socket answering one view per scene in the shape the WASM client gives (an absent value
 * is `undefined`). The servers carry the names and records that are longest in practice.
 */
import { MemoryRouter } from 'react-router-dom';
import { VpnOfferCard } from '@/components/settings/vpn/offer/VpnOfferCard';
import { VpnServersCard } from '@/components/admin/workspace-settings/network/VpnServersCard';
import { VpnPanel } from '@/components/settings/vpn/VpnPanel';
import { VpnTraySwitch } from '@/components/settings/vpn/VpnTraySwitch';
import { MANY_WINDOWS, Stage } from './scenarios-desktop.jsx';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { reported, withLive } from '@/lib/vpn/__tests__/live-path-fixtures';
import { connectedView, FRANKFURT, LISBON, MIRA, offView, SESSION, UNCHOSEN } from '@/lib/vpn/__tests__/vpn-view-fixtures';

const FULL_TUNNEL = { ...FRANKFURT, cid: 9_004n, label: 'full-tunnel test', region: null };
const offered = [FULL_TUNNEL, FRANKFURT, LISBON, { ...MIRA, label: 'Bartholomew Extraordinarily-Long-Surname', records: { Connections: { days: 365 } }, states: { on: true, days: 365 } }];
const server = { WorkspaceServer: { cid: FULL_TUNNEL.cid } };

const up = (over) => ({ ...connectedView({ server: FULL_TUNNEL.cid, ...over }), offered, settings: { ...UNCHOSEN, enabled: true, server } });
const GATEWAY = { ...FULL_TUNNEL, label: 'Frankfurt production gateway' };
const KEEPING = { ...GATEWAY, records: { Connections: { days: 365 } }, states: { on: true, days: 365 }, records_due: 365 };
const through = (carrier) => withLive(up({}), reported(carrier, Date.UTC(2026, 11, 26, 14, 5)));

const VIEWS = {
  'vpn-off': offView({ offered, settings: { ...UNCHOSEN, server } }),
  'vpn-direct': through('Direct'),
  // Citadel's own traffic goes through too, with the longest reason the address is still seen.
  'vpn-own-traffic': { ...through('Direct'), settings: { ...UNCHOSEN, enabled: true, server, include_citadel: true }, own_traffic: { can_include: true, address_seen: 'OlderWorkspace' } },
  'vpn-own-traffic-cannot': offView({ offered, settings: { ...UNCHOSEN, server }, own_traffic: { can_include: false, address_seen: null } }),
  'vpn-long-name': { ...through('Direct'), offered: [GATEWAY, ...offered.slice(1)] },
  'vpn-relay': through({ Relay: { name: null } }),
  // A longer name than the dialog's buttons are wide, and a change the server has not confirmed.
  'vpn-recording': { ...through('Direct'), offered: [GATEWAY, ...offered.slice(1)], records: { choice: 'Off', kept: { Connections: { days: 365 } }, waiting: true } },
  'vpn-records-asked': offView({ offered: [KEEPING, ...offered.slice(1)], settings: { ...UNCHOSEN, server } }),
  'vpn-records-longer': { ...up({ state: { Stopped: 'KeepsMoreRecords' }, blocking: true }), offered: [KEEPING, ...offered.slice(1)] },
  'vpn-blocked': { ...up({ state: 'Blocked', blocking: true }), turn_off_command: 'citadel-agent --turn-vpn-off' },
  // The longest a stop is said: why, that a block may remain, and both ways on.
  'vpn-stopped': { ...up({ state: { Stopped: 'RelayRuleClosed' }, blocking: null }), offered: [GATEWAY, ...offered.slice(1)], turn_off_command: 'citadel-agent --turn-vpn-off' },
};

/** A desktop whose tools hold the switch: off, on, and the two longest words it shows. */
const DESKS = {
  'desk-vpn-off': VIEWS['vpn-off'],
  'desk-vpn-on': VIEWS['vpn-direct'],
  'desk-vpn-blocked': VIEWS['vpn-blocked'],
  'desk-vpn-reconnecting': up({ state: { Reconnecting: { attempt: 3, next_try_ms: 8_000n, because: null } }, blocking: true }),
  'desk-vpn-asks': { ...VIEWS['vpn-off'], offered: [FULL_TUNNEL], workspace_agreed: false },
};

const signedIn = async () => SESSION;

function answersWith(view) {
  registerConversationSender(async (request) => {
    const { request_id, settings = view.settings } = /** @type {{ request_id: string, settings?: typeof view.settings }} */ (Object.values(request)[0]);
    queueMicrotask(() => { eventEmitter.emit('websocket-message', asTheClientGives({ VpnSettings: { ...view, settings, request_id } })); });
  });
}

function Panel({ view }) {
  answersWith(view);
  return (
    <MemoryRouter>
      <div style={{ padding: 16, maxWidth: 672 }} data-testid="vpn-harness">
        <VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={null} hosted={false} graph={null} />
      </div>
    </MemoryRouter>
  );
}

const NO_ANSWER = new Proxy({}, { get: () => () => new Promise(() => {}) });

function DeskWithVpn({ view }) {
  answersWith(view);
  const tools = <VpnTraySwitch account={SESSION} workspace="Tidewater Labs" managesNetwork={false} policyApi={/** @type {any} */ (NO_ANSWER)} hosted={false} />;
  return <MemoryRouter><Stage open={MANY_WINDOWS} tools={tools} /></MemoryRouter>;
}

const KNOWN = [
  { cid: 9_101n, name: 'Bartholomew Extraordinarily-Long-Surname', username: 'bartholomew.extraordinarily-long' },
  { cid: 9_102n, name: 'Mira Okafor', username: 'mira' },
];
const lent = (over, offer) => ({
  cid: SESSION, request_id: null, cannot_lend: null, state: 'Off', used_by: [], cannot_write: null, ...over,
  offer: { enabled: false, to: { Chosen: { people: [], rooms: [] } }, limits: { total_kbps: 50_000, per_person_kbps: 20_000 }, blocked_ports: [], records: { on: false, days: 30, most_mb: 100 }, ...offer },
});
const OFFERS = {
  'vpn-offer-off': lent({}),
  'vpn-offer-on': lent({ state: 'On', used_by: KNOWN.map((p) => p.cid) }, { enabled: true, to: { Chosen: { people: KNOWN.map((p) => p.cid), rooms: [] } } }),
  'vpn-offer-recording': lent({ state: 'On' }, { enabled: true, to: 'Everybody', records: { on: true, days: 30, most_mb: 100 } }),
  'vpn-offer-cannot': lent({ cannot_lend: 'NotOnThisSystem' }),
  'vpn-offer-ended': lent({ state: { Ended: { because: 'ServerNotKnown' } } }, { enabled: true, to: 'Everybody' }),
};

function Offer({ holds }) {
  registerConversationSender(async (request) => {
    const { request_id, offer = holds.offer } = /** @type {{ request_id: string, offer?: typeof holds.offer }} */ (Object.values(request)[0]);
    queueMicrotask(() => { eventEmitter.emit('websocket-message', asTheClientGives({ VpnOffer: { ...holds, offer, request_id } })); });
  });
  return (
    <div style={{ padding: 16, maxWidth: 672 }} data-testid="vpn-harness">
      <VpnOfferCard cid={SESSION} workspace="Tidewater Labs" known={{ people: KNOWN, spaces: [{ id: 'n1', label: 'Client engagements › Tidewater production readiness' }] }} network={{ graph: null, choices: new Map() }} spacesLabel="Spaces" onAllow={() => {}} />
    </div>
  );
}

/** @returns {import('@/lib/vpn/advertise-port').VpnPolicyAnswer} */
const answer = (/** @type {boolean} */ records_default) => ({
  policy: { advertised: [FRANKFURT.cid], allow_citadel_relays: false }, hosted: true, own_turn: false, own_server: null, records_default,
  candidates: [{ cid: FRANKFURT.cid, label: 'Frankfurt production gateway', operator: 'Bartholomew Extraordinarily-Long-Surname', region: 'Frankfurt', online: true, keeps: { by_default: 'Counts', days: 365, follows_workspace: true, cannot_write: null } }],
});

/** The admins' card, with the workspace server answering each change. */
function Servers() {
  const api = { read: async () => answer(false), save: async () => answer(false), keepRecords: async (/** @type {boolean} */ on) => answer(on) };
  return <MemoryRouter><div style={{ padding: 16, maxWidth: 672 }} data-testid="vpn-harness"><VpnServersCard api={api} hosted /></div></MemoryRouter>;
}

export const VPN_SCENARIOS = Object.fromEntries([
  ...Object.entries(VIEWS).map(([name, view]) => [name, () => <Panel view={view} />]),
  ...Object.entries(DESKS).map(([name, view]) => [name, () => <DeskWithVpn view={view} />]),
  ['vpn-servers', Servers],
  ...Object.entries(OFFERS).map(([name, holds]) => [name, () => <Offer holds={holds} />]),
]);
