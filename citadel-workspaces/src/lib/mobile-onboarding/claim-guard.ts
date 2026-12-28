/**
 * Before the browser's agent takes the accounts over from this browser's copy: how old is that
 * copy? Pure.
 *
 * The copy is kept current by mirroring the installed agent every ten seconds, and each mirror
 * renews that agent's lease in this browser's store (installed-agent-writer.ts). So the lease's
 * expiry dates the copy: one that lapsed long ago was last brought up to date about then. Taking
 * the accounts over from it, and later handing them back, puts the old copy over what the
 * installed agent did since (2026-12-20: contacts added after the copy froze were lost that way).
 * So a takeover from a stale copy is never quiet: the person is told what it would cost before
 * they choose the browser (claim-guard-words.ts), and the choice is logged.
 */

/** A copy this far behind the lease that dated it is stale: ten lease lifetimes, i.e. minutes, not a blip. */
export const BROWSER_COPY_STALE_AFTER_MS: number = 5 * 60_000;

export type BrowserCopy =
  /** No installed agent wrote this browser's store, or its age is not known: nothing to warn of. */
  | { readonly kind: 'unknown' }
  | { readonly kind: 'fresh' }
  /** The installed agent's lease lapsed `lapsedAgoMs` ago: the copy is about that old. */
  | { readonly kind: 'stale'; readonly lapsedAgoMs: number }
  /** The accounts are an installed agent's that copies nothing back (given-copy.ts): current until `lapsedAgoMs` ago. */
  | { readonly kind: 'given'; readonly lapsedAgoMs: number };

export interface CopyDating {
  /** Who the store's lease names as its writer. */
  readonly holder: 'installed-agent' | 'in-page-agent' | 'none';
  /** When that lease lapses (ms since the epoch); null with no lease. */
  readonly expiresAtMs: number | null;
  readonly nowMs: number;
  readonly staleAfterMs: number;
}

export function browserCopy(d: CopyDating): BrowserCopy {
  if (d.holder !== 'installed-agent' || d.expiresAtMs === null) return { kind: 'unknown' };
  const lapsedAgoMs: number = d.nowMs - d.expiresAtMs;
  return lapsedAgoMs >= d.staleAfterMs ? { kind: 'stale', lapsedAgoMs } : { kind: 'fresh' };
}

/** A copy the browser gave away: old from the first moment, so never fresh. */
export function givenBrowserCopy(currentUntilMs: number, nowMs: number): BrowserCopy {
  return { kind: 'given', lapsedAgoMs: Math.max(0, nowMs - currentUntilMs) };
}
