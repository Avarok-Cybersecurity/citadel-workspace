/**
 * TEST DOUBLE: the tab, page and glue halves of a runtime, and the server's answer to a choice, for a test about zones.
 * Such a test mounts no app tab and no app page, so one asked for is a test mounting something it did not mean to, and it says so.
 */
import type { AppInstall, PeerConsent } from 'citadel-workspace-client-ts';
import type { ConsentChoice } from '@/lib/citadel-apps/member-consent-types';
import type { AppsResult } from '@/lib/workspace-service/apps-operations';
import type { AppZoneHandle, AppZoneRuntime, GlueHandle, ZoneDataPort } from '../../app-zone-environment';

export const NO_TABS: AppZoneRuntime['mountPane'] = (): AppZoneHandle => {
  throw new Error('this zone test mounts no app tab');
};

export const NO_PAGES: AppZoneRuntime['mountPage'] = (): AppZoneHandle => {
  throw new Error('this test mounts no app page');
};

/** The glue half, for the same tests: they bind no first-party app's ports either. */
export const NO_GLUE: AppZoneRuntime['bindGlue'] = (): GlueHandle => {
  throw new Error('this zone test binds no glue app');
};

/** The server's answer to a member's P2P and topic choice, for tests that never send one: it is taken as sent. */
/** No zone here installs anything; a page that tries is a test that should say so. */
export const NO_INSTALL: ZoneDataPort['install'] = async (): Promise<AppsResult<AppInstall>> => { throw new Error('this test installs nothing'); };
export const ANSWER_TAKEN: ZoneDataPort['setPeerConsentForMe'] = async (_installId: string, answer: ConsentChoice): Promise<AppsResult<PeerConsent>> => ({ ok: true, value: { ...answer, at_ms: 1n } });
