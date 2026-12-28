/**
 * At boot, before any page reads the address: the links that must survive sign-in are kept and
 * their keys taken out of the address -- a secure link (`?redirect=&server=`, share/pending-redirect.ts)
 * an app link (`/workspace?app=…`, citadel-apps/app-link.ts) and a sign-in's return
 * (`?continue=<path>`, destinations/pending-destination.ts). Each sees the address the one before it
 * left. A short sign-in link whose hash was encoded on its way here is put right first.
 */
import ROUTE_PATHS from '@/app-route-paths.json';
import type { HandoffStorage } from '@/lib/chat/draft-handoff';
import { capturePendingRedirect } from '@/lib/share/pending-redirect';
import { captureAppLink } from '@/lib/citadel-apps/app-link-capture';
import { captureReturn } from '@/lib/destinations/pending-destination';

interface BootAddress {
  pathname: string;
  search: string;
  hash: string;
}

/** `/s#<request>` for `/s%23<request>`: some terminals encode the hash of the link they open. Null for any other path. */
function withItsHash(pathname: string): string | null {
  const request: string | undefined = /^\/s%23(.+)$/.exec(pathname)?.[1];
  return request === undefined ? null : `${ROUTE_PATHS.signInShort}#${request}`;
}

export function captureBootLinks(address: BootAddress, storage: HandoffStorage | null, replaceUrl: (url: string) => void): void {
  let search: string = address.search;
  const replace = (next: string): void => {
    search = next === '' ? '' : `?${next}`;
    replaceUrl(`${address.pathname}${search}${address.hash}`);
  };
  const unencoded: string | null = search === '' && address.hash === '' ? withItsHash(address.pathname) : null;
  if (unencoded !== null) {
    replaceUrl(unencoded);
    return;
  }
  capturePendingRedirect(search, storage, replace);
  captureAppLink(address.pathname, search, storage, replace);
  captureReturn(search, storage, replace, Date.now());
}
