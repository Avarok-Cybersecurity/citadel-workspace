/**
 * Carrying an invite from the browser into the installed app.
 *
 * On iOS the app added to the Home Screen has storage of its own: nothing Safari saved, and
 * possibly not even the link it was opened from, reaches it. So the invite crosses by hand.
 * The browser shows the invite and copies it (`handoffText`); the installed app's first launch
 * offers to paste or type it (`readHandedOffInvite`). On Android the two share storage and the
 * pasted step never shows.
 *
 * What crosses is the invite link the invite dialog already makes (invite-link.ts), and only
 * its server address: an address is public, and everything secret (a workspace password, an
 * account) is entered in the app, never carried in a URL or on the clipboard. A pasted link
 * with anything else in it is reduced to that address.
 */
import { inviteLink, joinServerFrom } from '@/lib/invite-link';

export interface PendingInvite {
  readonly server: string;
}

function fromParams(params: URLSearchParams): PendingInvite | null {
  if (params.get('join') !== '1') return null;
  const server: string | null = joinServerFrom(params);
  return server === null ? null : { server };
}

/** The invite on a page URL, when it is a join link that names a server. */
export function inviteFromPageUrl(href: string): PendingInvite | null {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  return fromParams(url.searchParams);
}

const LINK_IN_TEXT: RegExp = /https?:\/\/\S+/;

/** What the person pasted or typed into the installed app: an invite link, or the bare address. */
export function readHandedOffInvite(raw: string): PendingInvite | null {
  const text: string = raw.trim();
  if (text.length === 0) return null;
  const link: RegExpExecArray | null = LINK_IN_TEXT.exec(text);
  if (link !== null) return inviteFromPageUrl(link[0]);
  // A bare address goes through the same check as a link's server parameter.
  return fromParams(new URLSearchParams({ join: '1', server: text }));
}

/** What the browser copies for the installed app to read. */
export function handoffText(origin: string, invite: PendingInvite): string {
  return inviteLink(origin, invite.server);
}
