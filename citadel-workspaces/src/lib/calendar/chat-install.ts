/**
 * Adding the Calendar to a chat, as any member of the chat may do for a first-party app (the
 * kernel's `rules::chat_first_party`): installed at the chat itself, granted everything it does
 * not mark optional and its chat store (`storage.scope`), under the key its listing names.
 */
import type { Capability } from 'citadel-workspace-client-ts';
import { chatScopeOf, type ChatPlace } from '@/lib/citadel-apps/chat-scope';
import { listingOffer } from '@/lib/citadel-apps/listing-offer';
import type { ListedApp } from '@/lib/citadel-apps/listing-model';
import type { InstallChoice } from '@/lib/workspace-service/apps-operations';

/** The one optional capability a chat's Calendar needs: where the chat's own events are kept. */
const CHAT_STORE: Capability = 'storage.scope';

export function chatCalendarChoice(app: ListedApp, chat: ChatPlace, me: string): InstallChoice {
  const m: ListedApp['manifest'] = app.manifest;
  const granted: Capability[] = m.capabilities
    .filter((r: ListedApp['manifest']['capabilities'][number]) => !r.optional || r.cap === CHAT_STORE)
    .map((r: ListedApp['manifest']['capabilities'][number]) => r.cap);
  return {
    appId: m.id, version: m.version, listing: listingOffer(app.listing), scope: chatScopeOf(chat, me), granted,
    pinnedPublisherKey: m.publisher.mldsa65_public_key, injectRequirement: false, surfaces: null,
  };
}
