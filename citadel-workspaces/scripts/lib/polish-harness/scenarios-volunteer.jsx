/** Volunteer Mode's row and consent row, off, helping and unable, and the volunteered path chip with a long name. */
import { VolunteerModeRow } from '@/components/settings/VolunteerModeRow';
import { PeerRelayConsentRow } from '@/components/settings/PeerRelayConsentRow';
import { ConnectionPathLabel } from '@/components/p2p/ConnectionPathLabel';
import { NO_ACTIVITY, withEvent } from '@/lib/volunteer/tunnels';
import { VOLUNTEER_PATH_COPY } from '@/lib/ice-servers/chat-path-copy';

const NOOP = () => {};
const mode = (enabled) => ({ mode: { enabled, bandwidth: 'mbit5', help_with_calls: false }, relay_use: 'workspace' });
let busy = withEvent(NO_ACTIVITY, { started: { between: [3n, 5n] } }, Date.UTC(2026, 11, 20, 14, 2));
busy = withEvent(busy, { started: { between: [7n, 9n] } }, Date.UTC(2026, 11, 20, 14, 5));
busy = withEvent(busy, { stopped: { between: [11n, 13n], reason: 'link_lost', bytes: 3_100_000n, seconds: 60 } }, Date.UTC(2026, 11, 20, 14, 8));

function Rows({ settings, canVolunteer, activity }) {
  return (
    <div style={{ padding: 16 }} data-testid="volunteer-harness">
      <VolunteerModeRow settings={settings} canVolunteer={canVolunteer} activity={activity} saving={false} onChange={NOOP} />
      <PeerRelayConsentRow settings={settings} saving={false} onChange={NOOP} />
    </div>
  );
}

const NAME = 'Bartholomew Extraordinarily-Long-Surname';

export const VOLUNTEER_SCENARIOS = {
  'volunteer-off': () => <Rows settings={mode(false)} canVolunteer activity={NO_ACTIVITY} />,
  'volunteer-helping': () => <Rows settings={mode(true)} canVolunteer activity={busy} />,
  'volunteer-cannot': () => <Rows settings={mode(false)} canVolunteer={false} activity={NO_ACTIVITY} />,
  'volunteer-chip': () => (
    <div style={{ padding: 16, display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap', minWidth: 0 }} data-testid="volunteer-harness">
      <span>Online</span>
      <ConnectionPathLabel label={{ text: VOLUNTEER_PATH_COPY.chip(NAME), tooltip: VOLUNTEER_PATH_COPY.why(NAME), kind: 'relayed', volunteer: true }} onOpenPath={NOOP} />
      <span data-testid="volunteer-chip-neighbour">End-to-end encrypted</span>
    </div>
  ),
};
