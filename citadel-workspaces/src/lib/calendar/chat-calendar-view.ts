/**
 * What a chat's Calendar shows, from what its page knows (zone-state.ts's facts): the chat's own
 * install of the Calendar, if it has one, and whether it can run for this member now. A chat's
 * install never covers a page (install-covers.ts), so it is found by its scope naming this chat
 * (`scopeIsChat`), not by coverage. Pure.
 */
import type { AppInstall, AppManifest } from 'citadel-workspace-client-ts';
import { scopeIsChat, type ChatPlace } from '@/lib/citadel-apps/chat-scope';
import type { ZoneFacts } from '@/components/office/app-zone/zone-state';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import { CALENDAR_APP_ID } from './app-id';

export type ChatCalendarView =
  | { readonly kind: 'loading' }
  /** The installs or the listing could not be read: asking again may find them. */
  | { readonly kind: 'failed' }
  /** The workspace's server does not offer the Calendar, or refused to say who has it. */
  | { readonly kind: 'unavailable' }
  /** No Calendar has been added to this chat. */
  /** Not added: `app` is the listing it would be added from. */
  | { readonly kind: 'absent'; readonly app: ListedApp }
  /** Added, and turned off by this member: they can turn it back on. */
  | { readonly kind: 'disabled'; readonly install: AppInstall }
  /** Added, and waiting on an admin (a new version to agree to, or suspended). */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'ready'; readonly install: AppInstall; readonly manifest: AppManifest };

export function chatCalendarView(facts: ZoneFacts, chat: ChatPlace): ChatCalendarView {
  if (facts.installs === 'failed' || facts.listing === 'failed') return { kind: 'failed' };
  if (facts.installs === 'unavailable' || facts.listing === 'unavailable') return { kind: 'unavailable' };
  if (facts.installs === 'loading' || facts.listing === 'loading' || facts.me === null) return { kind: 'loading' };
  const me: string = facts.me;
  const ours: AppInstall[] = facts.installs.filter((i: AppInstall) => i.app_id === CALENDAR_APP_ID && scopeIsChat(i.scope, chat, me));
  if (ours.length === 0) return { kind: 'absent', app: facts.listing };
  const on: AppInstall[] = ours.filter((i: AppInstall) => !facts.disabledForMe.has(i.id));
  if (on.length === 0) return { kind: 'disabled', install: ours[0] as AppInstall };
  const active: AppInstall | undefined = on.find((i: AppInstall) => i.state === 'Active');
  return active === undefined ? { kind: 'waiting' } : { kind: 'ready', install: active, manifest: facts.listing.manifest };
}
