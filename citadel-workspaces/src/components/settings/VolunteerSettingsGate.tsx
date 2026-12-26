/**
 * The account's volunteer settings, read once from the agent for the session this window acts as
 * and saved through it, for whatever is drawn from them: the Volunteer page, and the consent row
 * in Privacy. A change the agent refuses is reverted and said in a toast that can try it again; a
 * read that failed says so where the rows would be, and can read again. Nothing is drawn until
 * the agent has answered.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';
import { useToast } from '@/hooks/use-toast';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '@/lib/recovery-route/recovery';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import { useVolunteerSettings, type LimitBounds, type VolunteerState } from './use-volunteer-settings';

/** The state once the agent has answered: settings and bounds are there. */
export type HeldVolunteerState = VolunteerState & { settings: VolunteerSettings; bounds: LimitBounds };

interface Props {
  resolveCid: () => Promise<bigint | null>;
  children: (held: HeldVolunteerState) => JSX.Element;
}

/**
 * The settings with the one way a change is reported: a saved toast, or a failed one that can try
 * again. For the gate below, and for anything else that changes Volunteer Mode (the invitation).
 */
export function useToastedVolunteerSettings(resolveCid: () => Promise<bigint | null>): VolunteerState {
  const { toast } = useToast();
  const onSaved: (held: VolunteerSettings) => void = useCallback((held: VolunteerSettings): void => { toast({ title: 'Settings saved', description: VOLUNTEER_COPY.saved(held.mode.enabled) }); }, [toast]);
  // The toast's retry sends what was attempted through the hook's latest update.
  const update: React.MutableRefObject<(next: VolunteerSettings) => void> = useRef<(next: VolunteerSettings) => void>((): void => undefined);
  const onFailed: (message: string, attempted: VolunteerSettings) => void = useCallback((message: string, attempted: VolunteerSettings): void => {
    recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { update.current(attempted); } }), { title: VOLUNTEER_COPY.failed, description: message });
  }, []);
  const state: VolunteerState = useVolunteerSettings(resolveCid, onSaved, onFailed);
  update.current = state.update;
  return state;
}

export function VolunteerSettingsGate({ resolveCid, children }: Props): JSX.Element | null {
  const state: VolunteerState = useToastedVolunteerSettings(resolveCid);
  const { follow } = state;
  useEffect((): (() => void) => follow(), [follow]);
  if (state.error !== null) {
    return <RecoveryNotice recovery={recovery('panel.unreadable', { retry: async (): Promise<void> => { state.reread(); } })} message={state.error} />;
  }
  if (state.settings === null || state.bounds === null) return null;
  return children({ ...state, settings: state.settings, bounds: state.bounds });
}
