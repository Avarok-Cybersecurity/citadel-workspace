/** The account's volunteer settings inside a node's details: the same rows as Settings → Volunteer, over the same requests. */
import { useCallback } from 'react';
import '@/styles/settings-page.css';
import { PeerRelayConsentRow } from '@/components/settings/PeerRelayConsentRow';
import { VolunteerModeRow } from '@/components/settings/VolunteerModeRow';
import { VolunteerSettingsGate, type HeldVolunteerState } from '@/components/settings/VolunteerSettingsGate';
import { limitsKey, VolunteerNetworkTab } from '@/components/settings/volunteer/VolunteerNetworkTab';

/** `consent`: only whether volunteers may carry you, beside a volunteer; `all`: also what you volunteer, for this device. */
export function VolunteerSettings({ cid, show }: { cid: bigint; show: 'consent' | 'all' }): JSX.Element {
  const resolveCid: () => Promise<bigint | null> = useCallback(async (): Promise<bigint | null> => cid, [cid]);
  return (
    <VolunteerSettingsGate resolveCid={resolveCid}>
      {(held: HeldVolunteerState): JSX.Element => (
        <div data-testid="node-volunteer-settings">
          {show === 'all' && (
            <>
              <VolunteerModeRow settings={held.settings} canVolunteer={held.canVolunteer} pausesInBackground={held.pausesInBackground} activity={held.activity} saving={held.saving} onChange={held.update} />
              <VolunteerNetworkTab key={limitsKey(held.settings.mode.limits)} settings={held.settings} bounds={held.bounds} canVolunteer={held.canVolunteer} saving={held.saving} onChange={held.update} />
            </>
          )}
          <PeerRelayConsentRow settings={held.settings} saving={held.saving} onChange={held.update} />
        </div>
      )}
    </VolunteerSettingsGate>
  );
}
