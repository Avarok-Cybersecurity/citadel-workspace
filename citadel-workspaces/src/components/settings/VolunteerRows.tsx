/**
 * Volunteer Mode and the consent to be carried by a volunteer, read once from the agent for the
 * session this window acts as, and saved through it. A change the agent refuses is reverted and
 * said in a toast that can try it again; a read that failed says so where the rows would be, and
 * can read again.
 */
import { useCallback, useRef } from 'react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { useToast } from '@/hooks/use-toast';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import { useVolunteerSettings, type VolunteerState } from './use-volunteer-settings';
import { VolunteerModeRow } from './VolunteerModeRow';
import { PeerRelayConsentRow } from './PeerRelayConsentRow';

export function VolunteerRows({ resolveCid }: { resolveCid: () => Promise<bigint | null> }): JSX.Element | null {
  const { toast } = useToast();
  const onSaved: (held: VolunteerSettings) => void = useCallback((held: VolunteerSettings): void => { toast({ title: 'Settings saved', description: VOLUNTEER_COPY.saved(held.mode.enabled) }); }, [toast]);
  // The toast's retry sends what was attempted through the hook's latest update.
  const update: React.MutableRefObject<(next: VolunteerSettings) => void> = useRef<(next: VolunteerSettings) => void>((): void => undefined);
  const onFailed: (message: string, attempted: VolunteerSettings) => void = useCallback((message: string, attempted: VolunteerSettings): void => {
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { update.current(attempted); } }), { title: VOLUNTEER_COPY.failed, description: message });
  }, []);
  const state: VolunteerState = useVolunteerSettings(resolveCid, onSaved, onFailed);
  update.current = state.update;
  if (state.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { state.reread(); } })} message={state.error} />;
  }
  if (state.settings === null) return null;
  return (
    <>
      <VolunteerModeRow settings={state.settings} canVolunteer={state.canVolunteer} activity={state.activity} saving={state.saving} onChange={state.update} />
      <PeerRelayConsentRow settings={state.settings} saving={state.saving} onChange={state.update} />
    </>
  );
}
