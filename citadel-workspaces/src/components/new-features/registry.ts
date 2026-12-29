/**
 * Every feature the new-features modal can announce, in the order they are shown. Add one here
 * with an id never used before, `introducedIn` one above the last, and the same bump to
 * NEW_FEATURES_VERSION in citadel-workspace-types/src/new_features.rs: that version is what the
 * workspace server shows each account once (__tests__/the-registry-is-the-servers-version.test.ts).
 */
import { VOLUNTEER_FEATURE_ID } from '@/lib/new-features/volunteer-invite';
import { VPN_FEATURE_ID } from '@/lib/new-features/vpn-announce';
import type { FeatureAnnouncement } from './feature';
import { VolunteerInviteSource } from './volunteer/VolunteerInviteSource';
import { VpnAnnounceSource } from './vpn/VpnAnnounceSource';

/**
 * The announcements a build holds: the VPN's only in a build with the VPN flag (09 §9.3). Its
 * version is the crate's either way, so a build without it shows the set and finds nothing due.
 */
export function announcementsBuilt(vpn: boolean): readonly FeatureAnnouncement[] {
  return [
    { id: VOLUNTEER_FEATURE_ID, introducedIn: 1, Source: VolunteerInviteSource },
    ...(vpn ? [{ id: VPN_FEATURE_ID, introducedIn: 2, Source: VpnAnnounceSource }] : []),
  ];
}

export const FEATURE_ANNOUNCEMENTS: readonly FeatureAnnouncement[] = announcementsBuilt(__VPN__);
