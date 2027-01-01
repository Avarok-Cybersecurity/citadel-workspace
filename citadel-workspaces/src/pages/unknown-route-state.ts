/**
 * What the page says of an address this build does not know. Pure: use-newer-build-for-unknown-route.ts
 * asks the site and makes the reload.
 */
export type UnknownRoute =
  | 'asking'
  | 'loading'
  /** A newer build is out, and a call, an upload or an unsaved edit holds the reload. */
  | 'held'
  /** A newer build is out and could not be loaded: it may have this address, so nobody is told it does not exist. */
  | 'behind'
  /** No newer build has this address, as far as a reload can tell. */
  | 'missing'
  /** The site did not say. */
  | 'unknown';

/** `load-failed`: the newer build could not be loaded, so this page stays. */
export type RouteNews = UnknownRoute | 'load-failed';

/**
 * `loading` is this page's last word unless the load itself fails. The reload cancels whatever was
 * still loading, and what comes of that says nothing about the address: WebKit cancels the silent
 * update's own code, whose loader then raises the notice it would have taken (pwa/deploy-notice.ts).
 */
export function nextRoute(now: UnknownRoute, news: RouteNews): UnknownRoute {
  if (news === 'load-failed') return 'behind';
  return now === 'loading' ? now : news;
}
