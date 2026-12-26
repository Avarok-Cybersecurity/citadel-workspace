/**
 * Settings → Volunteer (its General, Network and Compute tabs, off, helping and unable), Privacy's
 * consent row with its link there, and the volunteered path chip with a long name.
 */
import { MemoryRouter } from 'react-router-dom';
import { VolunteerTabs } from '@/components/settings/volunteer/VolunteerPage';
import { PeerRelayConsent } from '@/components/settings/PeerRelayConsentSection';
import { ConnectionPathLabel } from '@/components/p2p/ConnectionPathLabel';
import { NO_ACTIVITY, withEvent } from '@/lib/volunteer/tunnels';
import { VOLUNTEER_PATH_COPY } from '@/lib/ice-servers/chat-path-copy';

const NOOP = () => {};
const limits = (totalKbps, peerKbps, tunnels, peerTunnels) => ({
  network: { bandwidth_kbps: { total: totalKbps, per_peer: peerKbps }, tunnels: { total: tunnels, per_peer: peerTunnels } },
});
const BOUNDS = { defaults: limits(5_000, 2_000, 4, 4), maxima: limits(1_000_000, 1_000_000, 16, 16) };
const mode = (enabled) => ({ mode: { enabled, limits: limits(12_500, 2_500, 8, 2), help_with_calls: false, vpn_relay: false, vpn_limits: { bandwidth_kbps: { total: 'Unlimited', per_peer: 'Unlimited' } } }, relay_use: 'workspace' });
let busy = withEvent(NO_ACTIVITY, { started: { between: [3n, 5n] } }, Date.UTC(2026, 11, 20, 14, 2));
busy = withEvent(busy, { started: { between: [7n, 9n] } }, Date.UTC(2026, 11, 20, 14, 5));
busy = withEvent(busy, { stopped: { between: [11n, 13n], reason: 'link_lost', bytes: 3_100_000n, seconds: 60 } }, Date.UTC(2026, 11, 20, 14, 8));

const held = (settings, canVolunteer, activity, pausesInBackground = false) => ({
  settings, canVolunteer, pausesInBackground, activity, bounds: BOUNDS, saving: false, error: null, update: NOOP, reread: NOOP, follow: () => NOOP,
});

function Page({ settings, canVolunteer, activity, inPage = false }) {
  return (
    <div style={{ padding: 16 }} data-testid="volunteer-harness">
      <VolunteerTabs held={held(settings, canVolunteer, activity, inPage)} />
    </div>
  );
}

const NAME = 'Bartholomew Extraordinarily-Long-Surname';

export const VOLUNTEER_SCENARIOS = {
  'volunteer-off': () => <Page settings={mode(false)} canVolunteer activity={NO_ACTIVITY} />,
  'volunteer-helping': () => <Page settings={mode(true)} canVolunteer activity={busy} />,
  'volunteer-in-page': () => <Page settings={mode(true)} canVolunteer activity={busy} inPage />,
  'volunteer-cannot': () => <Page settings={mode(false)} canVolunteer={false} activity={NO_ACTIVITY} />,
  'volunteer-consent': () => (
    <MemoryRouter>
      <div style={{ padding: 16 }} data-testid="volunteer-harness">
        <PeerRelayConsent held={held(mode(false), true, NO_ACTIVITY)} />
      </div>
    </MemoryRouter>
  ),
  'volunteer-chip': () => (
    <div style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap', minWidth: 0 }} data-testid="volunteer-harness">
      <span>Online</span>
      <ConnectionPathLabel label={{ text: VOLUNTEER_PATH_COPY.chip(NAME), tooltip: VOLUNTEER_PATH_COPY.why(NAME), kind: 'relayed', volunteer: true }} onOpenPath={NOOP} />
      <span data-testid="volunteer-chip-neighbour">End-to-end encrypted</span>
    </div>
  ),
};
