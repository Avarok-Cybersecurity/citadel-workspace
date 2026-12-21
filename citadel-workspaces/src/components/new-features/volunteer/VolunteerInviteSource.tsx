/**
 * Whether the invitation to volunteer is due, from what the agent holds for this account: due when
 * its agent can forward and Volunteer Mode is off (lib/new-features/volunteer-invite.ts). Decided
 * once, at the agent's first answer, so turning the switch on in the slide does not take the slide
 * away. An agent that cannot be read is not asked about: no invitation, said in the console.
 */
import { useEffect, useState } from 'react';
import type { Slide } from '@/components/slideshow/slide';
import { useToastedVolunteerSettings } from '@/components/settings/VolunteerSettingsGate';
import type { VolunteerState } from '@/components/settings/use-volunteer-settings';
import type { FeatureDue } from '@/lib/new-features/announce';
import { volunteerInviteDue } from '@/lib/new-features/volunteer-invite';
import type { FeatureSourceProps } from '../feature';
import { volunteerInviteSlide } from './VolunteerInviteSlide';

function dueNow(state: VolunteerState): FeatureDue {
  if (state.error !== null) return 'not-due';
  if (state.settings === null) return 'checking';
  return volunteerInviteDue({ canVolunteer: state.canVolunteer, enabled: state.settings.mode.enabled }) ? 'due' : 'not-due';
}

export function VolunteerInviteSource({ context, children }: FeatureSourceProps): JSX.Element {
  const state: VolunteerState = useToastedVolunteerSettings(context.resolveCid);
  const [decided, setDecided] = useState<FeatureDue>('checking');
  const now: FeatureDue = dueNow(state);
  if (decided === 'checking' && now !== 'checking') setDecided(now);
  useEffect((): void => {
    if (state.error !== null) console.warn('[new-features] Volunteer Mode could not be read, so it is not offered now:', state.error);
  }, [state.error]);
  if (decided !== 'due' || state.settings === null) return children({ due: decided === 'due' ? 'checking' : decided });
  const slide: Slide = volunteerInviteSlide({ settings: state.settings, saving: state.saving, pausesInBackground: state.pausesInBackground, onChange: state.update });
  return children({ due: 'due', slide });
}
