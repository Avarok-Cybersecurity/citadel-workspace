/**
 * An `AppsResponse` the marketplace acts on, read strictly: the variants it asks for, each of its
 * exact shape, or `Refused` with a refusal it knows. Anything else -- an unknown variant, a field
 * missing or extra, a wrong type -- is `malformed`, which every request treats as a refusal. The
 * installs list keeps the installs this version can read and leaves out one it cannot.
 */
import type { AppInstall, AppListing, AppsRefusal, Capability, PeerForMe, Permission } from 'citadel-workspace-client-ts';
import { everyMember } from '@/types/every-member';
import type { VariantName } from '@/types/variant-name';
import { ALL_PERMISSIONS } from '@/lib/permissions-service/types';
import { exactly, isAppListing, isCapability, isObject, isString, isStrings, keptOf, readEach, readInstall, single } from './install-shape';
import { readRuntimeAnswer, type RuntimeAnswer } from './apps-runtime-answer';
import { readPeerAnswer, readPeerForMe, type PeerAnswer } from './apps-peer-answer';
import { isAskState, readSocialAnswer, type SocialAnswer } from './apps-social-answer';
import { readSurfaceAnswer, type SurfaceAnswer } from './apps-surface-answer';
import { SURFACES } from '../manifest/manifest-shape';

export type AppsAnswer =
  | { kind: 'catalogue'; listings: AppListing[] }
  | { kind: 'listing'; listing: AppListing }
  /**
   * `disabledForMe`: the ids among `installs` the caller hid for themselves, as the server keeps
   * them; `peerForMe`: the caller's own P2P and topic answers and block list, per install.
   */
  | { kind: 'installs'; installs: AppInstall[]; disabledForMe: string[]; peerForMe: PeerForMe[] }
  | { kind: 'installed'; install: AppInstall }
  | { kind: 'uninstalled'; installId: string }
  | { kind: 'updated'; install: AppInstall }
  | { kind: 'up-to-date'; installId: string }
  | { kind: 'consented'; install: AppInstall }
  | { kind: 'disabled-for-me'; installId: string; disabled: boolean }
  | { kind: 'install-requested' }
  /** Pushed to the other members: an install changed; read the installs again. Says nothing more. */
  | { kind: 'installs-changed' }
  /** Pushed to the other members: a member's own answers changed, so what AuthorizePeer says may have. */
  | { kind: 'peer-answers-changed' }
  | RuntimeAnswer
  | PeerAnswer
  | SocialAnswer
  | SurfaceAnswer
  | { kind: 'refused'; refusal: AppsRefusal }
  | { kind: 'malformed' };

type BodyRefusal = Exclude<AppsRefusal, string>;
type RefusalName = VariantName<BodyRefusal>;
/** The refusals that name a capability. Both lists fail to compile when the enum changes under them. */
type CapabilityRefusal = { [K in RefusalName]: Extract<BodyRefusal, Record<K, unknown>>[K] extends Capability ? K : never }[RefusalName];

const UNIT_REFUSALS: readonly string[] = everyMember<Extract<AppsRefusal, string>>()([
  'Unavailable', 'ScopeNotSupported', 'ScopeOutsideAudience', 'BadSignature', 'ArtifactMismatch', 'VersionNotNewer',
  'NotActive', 'Policy', 'NoHost', 'HeaderManaged', 'ServerFeatureUnavailable', 'InstallRequestsNotOffered', 'ArtifactUnreachable',
  'NobodyCanApprove', 'NoSurfaceChosen',
]);
const CAPABILITY_REFUSALS: readonly string[] = everyMember<CapabilityRefusal>()(['CapabilityNotGrantable', 'FirstPartyOnly', 'NotRequested', 'RequiredCapabilityLeftOut', 'Ungranted']);
const isPermission = (v: unknown): v is Permission => isString(v) && (ALL_PERMISSIONS as string[]).includes(v);

export function isAppsRefusal(v: unknown): v is AppsRefusal {
  if (isString(v)) return UNIT_REFUSALS.includes(v);
  if (!isObject(v) || Object.keys(v).length !== 1) return false;
  const [name] = Object.keys(v);
  if (CAPABILITY_REFUSALS.includes(name)) return isCapability(v[name]);
  if (name === 'PermissionRequired') return isPermission(v[name]);
  if (name === 'AlreadyInstalled') return exactly(v[name], { install_id: isString });
  if (name === 'AlreadyAnswered') return isAskState(v[name]);
  if (name === 'SurfaceNotDeclared') return (SURFACES as readonly unknown[]).includes(v[name]);
  return (name === 'InvalidManifest' || name === 'NewerWorkspaceNeeded' || name === 'Limit') && isString(v[name]);
}

const field = <T>(v: unknown, name: string): T => (v as Record<string, Record<string, unknown>>)[name] as T;
const installIn = (v: unknown, name: string): AppInstall | null =>
  single(v, name, (x: unknown) => exactly(x, { install: (i: unknown) => i !== undefined })) ? readInstall(field<{ install: unknown }>(v, name).install) : null;
const INSTALL_ANSWERS: readonly (readonly [string, 'installed' | 'updated' | 'consented'])[] = [['Installed', 'installed'], ['Updated', 'updated'], ['Consented', 'consented']];
const hasId = (v: unknown, name: string): boolean => single(v, name, (x: unknown) => exactly(x, { install_id: isString }));

export function readAppsAnswer(payload: unknown): AppsAnswer {
  if (payload === 'InstallRequested') return { kind: 'install-requested' };
  if (payload === 'InstallsChanged') return { kind: 'installs-changed' };
  if (payload === 'PeerAnswersChanged') return { kind: 'peer-answers-changed' };
  if (single(payload, 'Refused', isAppsRefusal)) return { kind: 'refused', refusal: field<AppsRefusal>(payload, 'Refused') };
  if (single(payload, 'Catalogue', (x: unknown) => exactly(x, { listings: Array.isArray }))) {
    return { kind: 'catalogue', listings: keptOf(field<{ listings: unknown[] }>(payload, 'Catalogue').listings, isAppListing) };
  }
  if (single(payload, 'Listing', (x: unknown) => exactly(x, { listing: isAppListing }))) {
    return { kind: 'listing', listing: field<{ listing: AppListing }>(payload, 'Listing').listing };
  }
  if (single(payload, 'Installs', (x: unknown) => exactly(x, {
    installs: Array.isArray, disabled_for_me: isStrings, peer_for_me: Array.isArray,
  }))) {
    const i: { installs: unknown[]; disabled_for_me: string[]; peer_for_me: unknown[] } = field<{ installs: unknown[]; disabled_for_me: string[]; peer_for_me: unknown[] }>(payload, 'Installs');
    return { kind: 'installs', installs: readEach(i.installs, readInstall), disabledForMe: i.disabled_for_me, peerForMe: readEach(i.peer_for_me, readPeerForMe) };
  }
  for (const [name, kind] of INSTALL_ANSWERS) {
    const install: AppInstall | null = installIn(payload, name);
    if (install !== null) return { kind, install };
  }
  if (hasId(payload, 'Uninstalled')) return { kind: 'uninstalled', installId: field<{ install_id: string }>(payload, 'Uninstalled').install_id };
  if (hasId(payload, 'UpToDate')) return { kind: 'up-to-date', installId: field<{ install_id: string }>(payload, 'UpToDate').install_id };
  if (single(payload, 'DisabledForMe', (x: unknown) => exactly(x, { install_id: isString, disabled: (d: unknown) => typeof d === 'boolean' }))) {
    const d: { install_id: string; disabled: boolean } = field<{ install_id: string; disabled: boolean }>(payload, 'DisabledForMe');
    return { kind: 'disabled-for-me', installId: d.install_id, disabled: d.disabled };
  }
  return readRuntimeAnswer(payload) ?? readPeerAnswer(payload) ?? readSocialAnswer(payload) ?? readSurfaceAnswer(payload) ?? { kind: 'malformed' };
}
