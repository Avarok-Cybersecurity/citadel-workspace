/**
 * The one notice above the page. Being offline, an update, a restarting server and the numbered
 * retries each had a row of their own, and on a phone they stacked until the chat began halfway
 * down the screen. One is shown, by what the person can act on now (owner, 2026-12-26):
 *
 * 1. Offline: nothing else can be done until the network is back, an update included. What is being
 *    retried is that notice's detail, not a second one.
 * 2. Back online, for its moment, unless something is still wrong.
 * 3. An update: a press settles it, where a retry only asks for patience.
 * 4. The server link, being mended without anyone's help.
 *
 * Pure: the stores and the clock are the hook's (components/pwa/use-top-notice.ts).
 */
import type { ShownRetryProgress } from '@/lib/reconnect/retry-progress';
import type { UpdateSurface } from '@/lib/update/update-surface';

/** The session's server link, as it is being mended. */
export type LinkNotice =
  | { readonly kind: 'server'; readonly cause: 'reconnecting' | 'restarting'; readonly message: string }
  | { readonly kind: 'retry'; readonly progress: ShownRetryProgress };

export type TopNotice =
  | { readonly kind: 'none' }
  | { readonly kind: 'offline'; readonly detail: LinkNotice | null }
  | { readonly kind: 'back-online' }
  | { readonly kind: 'update'; readonly surface: Exclude<UpdateSurface, { kind: 'none' }> }
  | LinkNotice;

export interface TopNoticeInput {
  readonly online: boolean;
  readonly justReconnected: boolean;
  readonly update: UpdateSurface;
  readonly link: LinkNotice | null;
}

export function topNotice({ online, justReconnected, update, link }: TopNoticeInput): TopNotice {
  if (!online) return { kind: 'offline', detail: link };
  if (justReconnected && link === null) return { kind: 'back-online' };
  if (update.kind !== 'none') return { kind: 'update', surface: update };
  return link ?? { kind: 'none' };
}
