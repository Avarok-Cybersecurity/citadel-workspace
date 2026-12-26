/**
 * `resolvePendingRedirectWith`, wired to this tab: its stored link, its session, the toast.
 * The one function every post-sign-in path calls.
 */
import { toast } from 'sonner';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { getSelectedUser, type TabUserContext } from '@/lib/tab-context';
import { connectionManager } from '@/lib/connection';
import { tabIdentity, type TabIdentity } from '@/lib/tab-identity';
import type { StoredSession } from '@/types/session-types';
import { peekPendingRedirect, takePendingRedirect } from './pending-redirect';
import { takeDestination } from '@/lib/destinations/pending-destination';
import type { RedirectDeps, UnavailableNotice } from './resolve-pending-redirect';

async function thisTab(): Promise<TabIdentity> {
  const selection: TabUserContext | null = await getSelectedUser();
  const session: StoredSession | null = await connectionManager.getTabSelectedSession();
  return tabIdentity(selection, session);
}

/** The workspace server this tab's session is on, or null when it is not known. */
export async function thisTabsServer(): Promise<string | null> {
  return (await thisTab()).serverAddress ?? null;
}

/** The account this tab's session is, or null when it is not known. */
async function thisTabsAccount(): Promise<string | null> {
  return (await thisTab()).username ?? null;
}

/**
 * How a link that cannot be opened says so: kept on screen until dismissed. A notice that fades
 * while the page is still loading reads, to whoever looked away, as no answer at all.
 */
export function showUnavailable({ title, detail }: UnavailableNotice): void {
  toast.error(title, { description: detail, duration: Infinity, closeButton: true });
}

type Resolver = typeof import('./resolve-pending-redirect');

/** This tab's I/O for the resolver, loaded only when a link is waiting. */
async function hereDeps(navigate: (path: string) => void): Promise<{ resolver: Resolver; deps: RedirectDeps }> {
  const [resolver, { secureLinksApi }] = await Promise.all([import('./resolve-pending-redirect'), import('./secure-links-api')]);
  return {
    resolver,
    deps: {
      peek: () => peekPendingRedirect(browserSessionStorage()),
      take: () => takePendingRedirect(browserSessionStorage()),
      ready: secureLinksApi.ready,
      sessionServer: thisTabsServer,
      sessionAccount: thisTabsAccount,
      resolve: secureLinksApi.resolve,
      navigate,
      unavailable: showUnavailable,
    },
  };
}

/**
 * Open the link this tab arrived with; else go where the visitor was going before sign-in
 * (destinations/pending-destination.ts); else to `fallback` (null: stay). A secure link wins, and
 * the kept destination is dropped with it, so it cannot fire on a later load.
 *
 * Every ordinary sign-in has no link, and is answered here: the resolver, its target rules and the
 * secure-links client load only when there is one, so they stay off the landing page's critical
 * path (check-bundle-budget.mjs lists them in DEFERRED_MODULES).
 */
export async function resolvePendingRedirect(navigate: (path: string) => void, fallback: string | null): Promise<void> {
  const kept: string | null = takeDestination(browserSessionStorage(), Date.now());
  if (peekPendingRedirect(browserSessionStorage()) === null) {
    const to: string | null = kept ?? fallback;
    if (to !== null) navigate(to);
    return;
  }
  const { resolver, deps } = await hereDeps(navigate);
  return resolver.resolvePendingRedirectWith(deps, fallback);
}

/**
 * A link caught after boot (clicked inside the app): opened at once when this tab is signed in on
 * its server; otherwise left for the landing page's sign-in. See resolveInPlaceWith.
 */
export async function resolvePendingRedirectInPlace(navigate: (path: string) => void): Promise<boolean> {
  if (peekPendingRedirect(browserSessionStorage()) === null) return false;
  const { resolver, deps } = await hereDeps(navigate);
  return resolver.resolveInPlaceWith(deps);
}
