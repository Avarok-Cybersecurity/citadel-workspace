/**
 * Every surface's plan, by id. The id type is derived from these keys, never written by hand,
 * and the UX score (scripts/ux-score.mjs) reads this registry.
 */
import { APPS_SURFACES } from './apps';
import { BILLING_SURFACES } from './billing';
import { CALENDAR_SURFACES } from './calendar';
import { CLAIM_CODE_SURFACES } from './claim-code';
import { DESKTOP_SURFACES } from './desktop';
import { DEVICES_SURFACES } from './devices';
import { GENERAL_SURFACES } from './general';
import { GROUP_SURFACES } from './groups';
import { NETWORK_PATH_SURFACES } from './network-path';
import { OAUTH_SURFACES } from './oauth';
import { PHOTO_SURFACES } from './photo';
import { PUBLISHING_SURFACES } from './publishing';
import { PUSH_SURFACES } from './push';
import { SAVED_FILE_SURFACES } from './saved-file';
import { SESSION_SURFACES } from './session';
import { TOPIC_SURFACES } from './topic';
import { TURN_SERVER_SURFACES } from './turn-servers';
import { WAVE1_SURFACES } from './wave1';

export const SURFACES = {
  ...APPS_SURFACES,
  ...SESSION_SURFACES,
  ...TOPIC_SURFACES,
  ...GENERAL_SURFACES,
  ...WAVE1_SURFACES,
  ...CALENDAR_SURFACES,
  ...PHOTO_SURFACES,
  ...PUBLISHING_SURFACES,
  ...PUSH_SURFACES,
  ...DEVICES_SURFACES,
  ...SAVED_FILE_SURFACES,
  ...GROUP_SURFACES,
  ...OAUTH_SURFACES,
  ...TURN_SERVER_SURFACES,
  ...NETWORK_PATH_SURFACES,
  ...BILLING_SURFACES,
  ...CLAIM_CODE_SURFACES,
  ...DESKTOP_SURFACES,
} as const;

export type SurfaceId = keyof typeof SURFACES;

export type SurfacePlan<S extends SurfaceId> = (typeof SURFACES)[S];
