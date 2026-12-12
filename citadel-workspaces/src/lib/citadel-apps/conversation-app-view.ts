/**
 * What an app tab in a conversation shows, from what its page knows (zone-state.ts's facts): the
 * conversation's own install of the app, if it has one, and whether it can run for this member
 * now. A conversation's install never covers a space (install-covers.ts), so it is found by its
 * scope naming this conversation (placement.ts), not by coverage. Pure.
 */
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import type { ListedApp } from './listing-model';
import type { CloseReason } from './sdk/generated/CloseReason';
import { installsIn, type ConversationPlace } from './placement';

export type ConversationAppView =
  | { readonly kind: 'loading' }
  /** The installs or the listing could not be read: asking again may find them. */
  | { readonly kind: 'failed' }
  /** The workspace's server does not offer the app, or refused to say who has it. */
  | { readonly kind: 'unavailable' }
  /** Not added: `app` is the listing it would be added from. */
  | { readonly kind: 'absent'; readonly app: ListedApp }
  /** Added, and turned off by this member: they can turn it back on. */
  | { readonly kind: 'disabled'; readonly install: AppInstall }
  /** Added, and waiting on an admin (a new version to agree to, or suspended). */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'ready'; readonly install: AppInstall; readonly manifest: AppManifest };

export function conversationAppView(facts: ZoneFacts, place: ConversationPlace, appId: string): ConversationAppView {
  if (facts.installs === 'failed' || facts.listing === 'failed') return { kind: 'failed' };
  if (facts.installs === 'unavailable' || facts.listing === 'unavailable') return { kind: 'unavailable' };
  if (facts.installs === 'loading' || facts.listing === 'loading' || facts.me === null) return { kind: 'loading' };
  const ours: AppInstall[] = installsIn(facts.installs, place, facts.me).filter((i: AppInstall) => i.app_id === appId);
  if (ours.length === 0) return { kind: 'absent', app: facts.listing };
  const on: AppInstall[] = ours.filter((i: AppInstall) => !facts.disabledForMe.has(i.id));
  if (on.length === 0) return { kind: 'disabled', install: ours[0] as AppInstall };
  const active: AppInstall | undefined = on.find((i: AppInstall) => i.state === 'Active');
  return active === undefined ? { kind: 'waiting' } : { kind: 'ready', install: active, manifest: facts.listing.manifest };
}

/**
 * Why a conversation's running app closes, read from the install list first (as a space's zone
 * does, zone-close-reason.ts): gone is `uninstall`; turned off for this member or suspended is
 * `access_revoked`; another release of the same install is `version_update`; otherwise `unmount`.
 */
export function conversationCloseReason(running: AppInstall, facts: ZoneFacts, next: ConversationAppView): CloseReason {
  if (typeof facts.installs !== 'string') {
    const now: AppInstall | undefined = facts.installs.find((i: AppInstall) => i.id === running.id);
    if (now === undefined) return 'uninstall';
    if (facts.disabledForMe.has(now.id) || (typeof now.state === 'object' && 'Suspended' in now.state)) return 'access_revoked';
  }
  return next.kind === 'ready' && next.install.id === running.id && next.install.manifest_sha256 !== running.manifest_sha256 ? 'version_update' : 'unmount';
}
