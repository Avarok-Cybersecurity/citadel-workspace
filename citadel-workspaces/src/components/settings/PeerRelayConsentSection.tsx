/**
 * Privacy's part of volunteer relaying: the consent to be carried by a volunteer, and a link to
 * Settings → Volunteer, where helping others is chosen. Volunteer Mode itself is only there.
 */
import { Link } from 'react-router-dom';
import { VOLUNTEER_PAGE_COPY } from '@/lib/volunteer/copy';
import { settingsPath } from '@/lib/settings/sections';
import { PeerRelayConsentRow } from './PeerRelayConsentRow';
import { VolunteerSettingsGate, type HeldVolunteerState } from './VolunteerSettingsGate';

/** The consent row and the way to the Volunteer page, from settings the agent has answered with. */
export function PeerRelayConsent({ held }: { held: HeldVolunteerState }): JSX.Element {
  return (
    <>
      <PeerRelayConsentRow settings={held.settings} saving={held.saving} onChange={held.update} />
      <p className="text-xs text-muted-foreground" data-testid="volunteer-link-from-privacy">
        {VOLUNTEER_PAGE_COPY.linkLead}{' '}
        <Link to={settingsPath('volunteer', true)} className="inline-flex min-h-[44px] items-center font-medium text-foreground underline underline-offset-2">
          {VOLUNTEER_PAGE_COPY.linkFromPrivacy}
        </Link>
      </p>
    </>
  );
}

export function PeerRelayConsentSection({ resolveCid }: { resolveCid: () => Promise<bigint | null> }): JSX.Element {
  return (
    <VolunteerSettingsGate resolveCid={resolveCid}>
      {(held: HeldVolunteerState): JSX.Element => <PeerRelayConsent held={held} />}
    </VolunteerSettingsGate>
  );
}
