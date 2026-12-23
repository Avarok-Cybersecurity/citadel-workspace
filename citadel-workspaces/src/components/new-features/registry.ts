/**
 * Every feature the new-features modal can announce, in the order they are shown. Add one here
 * with an id never used before, `introducedIn` one above the last, and the same bump to
 * NEW_FEATURES_VERSION in citadel-workspace-types/src/new_features.rs: that version is what the
 * workspace server shows each account once (__tests__/the-registry-is-the-servers-version.test.ts).
 */
import { VOLUNTEER_FEATURE_ID } from '@/lib/new-features/volunteer-invite';
import type { FeatureAnnouncement } from './feature';
import { VolunteerInviteSource } from './volunteer/VolunteerInviteSource';

export const FEATURE_ANNOUNCEMENTS: readonly FeatureAnnouncement[] = [
  { id: VOLUNTEER_FEATURE_ID, introducedIn: 1, Source: VolunteerInviteSource },
];
