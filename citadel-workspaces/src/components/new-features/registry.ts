/**
 * Every feature the new-features modal can announce, in the order they are shown. Add one here
 * with an id never used before: an id is how an account is remembered to have seen it.
 */
import { VOLUNTEER_FEATURE_ID } from '@/lib/new-features/volunteer-invite';
import type { FeatureAnnouncement } from './feature';
import { VolunteerInviteSource } from './volunteer/VolunteerInviteSource';

export const FEATURE_ANNOUNCEMENTS: readonly FeatureAnnouncement[] = [
  { id: VOLUNTEER_FEATURE_ID, Source: VolunteerInviteSource },
];
