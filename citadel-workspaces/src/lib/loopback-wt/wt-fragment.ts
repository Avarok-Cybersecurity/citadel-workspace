/**
 * The installed agent's first-contact link: the menu-bar app opens the site with
 * `#wt=<port>.<sha-256 of its certificate, 64 lowercase hex>` (CONTRACT: loopback WebTransport v1).
 *
 * A fragment is never sent in an HTTP request, so the hash reaches no server and no log. The page
 * reads it before anything else looks at the address (bootstrap-wt-fragment.ts) and removes it
 * from the address and history at once; the hash is then held in memory only (wt-link.ts) and
 * tried only after every stored hash has failed (page-candidates.ts).
 *
 * The fragment may carry other parts, `&`-separated (`#about&wt=…`): only the `wt=` part is
 * taken, the rest is kept as it was. Parsing is strict: anything but the exact shape is no link,
 * though a malformed `wt=` part is still removed, so it lands in no history either.
 *
 * Pure: the address comes in as a string and goes out as one.
 */

export interface WtLink {
  readonly port: number;
  readonly hash: string;
}

export interface TakenFragment {
  /** The link, or null when there was none or it was malformed. */
  readonly link: WtLink | null;
  /** The fragment to leave in the address, with its `#`, or '' for none. */
  readonly rest: string;
  /** Whether a `wt=` part was present at all, so the address needs rewriting. */
  readonly found: boolean;
}

const WT_PART: RegExp = /^wt=([1-9][0-9]{0,4})\.([0-9a-f]{64})$/;

export function parseWtPart(part: string): WtLink | null {
  const m: RegExpExecArray | null = WT_PART.exec(part);
  if (m === null) return null;
  const port: number = Number(m[1]);
  return port <= 65_535 ? { port, hash: m[2] as string } : null;
}

/** `hash` is `location.hash`: '' or '#…'. */
export function takeWtFragment(hash: string): TakenFragment {
  if (!hash.startsWith('#')) return { link: null, rest: hash, found: false };
  const parts: string[] = hash.slice(1).split('&');
  const ours: string[] = parts.filter((p: string): boolean => p.startsWith('wt='));
  if (ours.length === 0) return { link: null, rest: hash, found: false };
  const kept: string[] = parts.filter((p: string): boolean => !p.startsWith('wt='));
  // Two `wt=` parts is not a link the app makes: neither is trusted.
  const link: WtLink | null = ours.length === 1 ? parseWtPart(ours[0] as string) : null;
  const restBody: string = kept.join('&');
  return { link, rest: restBody.length > 0 ? `#${restBody}` : '', found: true };
}

/** What the browser side needs: read the address once, rewrite it without adding history. */
export interface AddressBar {
  readonly hash: string;
  readonly pathname: string;
  readonly search: string;
  /** `history.replaceState(history.state, '', url)`. */
  replace(url: string): void;
}

/** Take the link out of the address; returns it (or null). The address is rewritten whenever a `wt=` part was there. */
export function takeWtLinkFromAddress(bar: AddressBar): WtLink | null {
  const taken: TakenFragment = takeWtFragment(bar.hash);
  if (taken.found) bar.replace(`${bar.pathname}${bar.search}${taken.rest}`);
  return taken.link;
}
