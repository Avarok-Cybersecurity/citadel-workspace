/**
 * Settings → Network as an owner sees it: the settings list beside the section, its heading and
 * sentence as the page draws them (section-panels.tsx), and the shipped NetworkSettings over the
 * TURN servers port's contract fake (src/test/turn-servers-fake.ts) with the mockup's rows.
 *
 * The map above them waits here (no agent); scenarios-network-map draws it.
 *
 *   network-settings          Office TURN and a branch pair to rotate, Citadel's three relays, two measured
 *   network-settings-empty    no TURN servers yet
 *   network-settings-refused  the list refused for want of ManageNetwork: asks the admins
 *   network-settings-no-answer  no list answered, so no limits and no form: the load error and Try again
 *   network-settings-full     the served max_servers (2) reached: no Add, and why
 *   network-settings-save-refused  the same list; a save refused as Invalid, said under the form
 *   network-settings-tested   the same list; Test on Office TURN answers TLS allocated, UDP not
 *   network-settings-test-refused  the same list; Test answers that the page's own agent can't test
 *
 * A test runs when its row's Test is pressed (the checks and the screenshots press it); the save
 * refusal shows once the form is filled and saved.
 */
import { useMemo } from 'react';
import { SettingsNav } from '@/components/settings/page/SettingsNav';
import { sectionSummary } from '@/components/settings/page/section-panels';
import { NetworkSettings } from '@/components/admin/workspace-settings/network/NetworkSettings';
import { shownSections } from '@/lib/settings/sections';
import { BRANCH_TURN, fakeTurnServers, OFFICE_TURN, SERVED_LIMITS } from '@/test/turn-servers-fake';
import { SettingsWorld } from './scenarios-settings.jsx';

const OWNER = { signedIn: true, isAdmin: true, adminAnswered: true, canEditWorkspace: true, managesNetwork: true, offersBilling: true, agentHasVpn: false };
/** @type {import('@/lib/turn-servers/citadel-relays').CitadelRelayView[]} */
export const RELAYS = [
  { label: 'Avarok relay 1', region: 'EU-West', operator: 'citadel', priority: 0 },
  { label: 'Avarok relay 2', region: 'US-East', operator: 'citadel', priority: 0 },
  { label: 'Cloudflare TURN', region: null, operator: 'third_party', priority: 10 },
];
export const RTTS = new Map([['Avarok relay 1', 31], ['Avarok relay 2', 88], ['Cloudflare TURN', 34]]);

/** @type {import('@/test/turn-servers-fake').FakeFailure} */
const NO_PERMISSION = { refusal: 'Permission', reason: 'Permission denied: managing TURN servers needs ManageNetwork' };
/** @type {import('@/test/turn-servers-fake').FakeFailure} */
const NO_ANSWER = { silent: 'The workspace server did not answer within 30 s.' };
/** @type {import('@/test/turn-servers-fake').FakeFailure} */
const INVALID = { refusal: 'Invalid', reason: 'URL 2 host is not a valid hostname or IP address' };

/**
 * @param {{ rows: import('citadel-workspace-client-ts').WorkspaceTurnServer[],
 *   refuseList?: import('@/test/turn-servers-fake').FakeFailure | null,
 *   refuseAdd?: import('@/test/turn-servers-fake').FakeFailure | null,
 *   limits?: import('citadel-workspace-client-ts').WorkspaceTurnLimits,
 *   testAnswer?: import('@/lib/turn-servers/types').TurnTestOutcome | null }} props
 */
function NetworkPage({ rows, refuseList = null, refuseAdd = null, limits = SERVED_LIMITS, testAnswer = null }) {
  // The fake is the port; a scenario's rows and limits are what the server would list.
  const api = useMemo(() => {
    const fake = fakeTurnServers(rows);
    fake.limits = { ...limits };
    fake.refuseNext.list = refuseList;
    fake.refuseNext.add = refuseAdd;
    fake.nextTest = testAnswer;
    return fake;
  }, [rows, refuseList, refuseAdd, limits, testAnswer]);
  return <NetworkFrame><NetworkSettings relays={RELAYS} rtts={RTTS} whyNone={null} api={api} map={null} /></NetworkFrame>;
}

/** The Settings page round the section, as the app draws it (scenarios-network-map uses it too). */
export function NetworkFrame({ children }) {
  return (
    <SettingsWorld as="owner" route="/settings/network">
      <div className="grid h-dvh min-h-0 grid-cols-1 bg-background md:grid-cols-[232px_minmax(0,1fr)]" data-testid="settings-page">
        <SettingsNav sections={shownSections(OWNER)} current="network" signedIn workspaceName="Tidewater Labs" className="max-md:hidden" />
        <section aria-labelledby="settings-section-title" data-testid="settings-section" data-section="network" className="min-h-0 min-w-0 overflow-y-auto px-[16px] pb-[28px] pt-[14px] md:px-[28px] md:pb-[32px] md:pt-[22px]">
          <div className="flex max-w-[860px] flex-col">
            <h1 id="settings-section-title" className="text-[20px] font-bold leading-tight tracking-tight text-foreground">Network</h1>
            <p className="mb-[10px] mt-[4px] text-[14px] text-muted-foreground">{sectionSummary('network', 'Tidewater Labs')}</p>
            {children}
          </div>
        </section>
      </div>
    </SettingsWorld>
  );
}

const LISTED = [OFFICE_TURN, BRANCH_TURN];
/** @type {import('@/lib/turn-servers/types').TurnTestOutcome} */
const MIXED = { kind: 'report', report: {
  cid: 0n, request_id: null, server_id: OFFICE_TURN.id, allocation_ms: 41, reachable: ['Tls'],
  attempts: [{ url_index: 0, transport: 'Tls', allocated: true, elapsed_ms: 41 }, { url_index: 1, transport: 'Udp', allocated: false, elapsed_ms: 10000 }],
} };
/** @type {import('@/lib/turn-servers/types').TurnTestOutcome} */
const UNSUPPORTED = { kind: 'refused', refusal: 'Unsupported' };
/** @type {import('citadel-workspace-client-ts').WorkspaceTurnServer[]} */
const NONE = [];
/** @type {import('citadel-workspace-client-ts').WorkspaceTurnLimits} */
const TWO_SERVERS = { ...SERVED_LIMITS, max_servers: 2 };

export const NETWORK_SETTINGS_SCENARIOS = {
  'network-settings': () => <NetworkPage rows={LISTED} />,
  'network-settings-empty': () => <NetworkPage rows={NONE} />,
  'network-settings-refused': () => <NetworkPage rows={LISTED} refuseList={NO_PERMISSION} />,
  'network-settings-no-answer': () => <NetworkPage rows={LISTED} refuseList={NO_ANSWER} />,
  'network-settings-full': () => <NetworkPage rows={LISTED} limits={TWO_SERVERS} />,
  'network-settings-save-refused': () => <NetworkPage rows={LISTED} refuseAdd={INVALID} />,
  'network-settings-tested': () => <NetworkPage rows={LISTED} testAnswer={MIXED} />,
  'network-settings-test-refused': () => <NetworkPage rows={LISTED} testAnswer={UNSUPPORTED} />,
};
