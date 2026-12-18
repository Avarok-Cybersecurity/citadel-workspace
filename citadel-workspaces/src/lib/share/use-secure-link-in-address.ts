/**
 * A secure link that reaches the address without a page load: one clicked in a chat or a document
 * is routed in place (shared/DocumentLink.tsx), so boot's capture (boot-links.ts) never sees it.
 *
 * Without this, the landing page opened with `?redirect=` still in the address and nothing kept:
 * the account picked there went where that account last was -- for someone who clicked the link in
 * a chat, that chat -- and the link was never opened. Now the link is kept and taken out of the
 * address the same way boot does it, and a tab already signed in on the link's server opens it at
 * once; any other tab is left on the landing page, whose sign-in opens it.
 */
import { useEffect } from 'react';
import { useLocation, useNavigate, type Location } from 'react-router-dom';
import type { NavigateFunction } from 'react-router';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { debugLog } from '@/lib/debug-config';
import { capturePendingRedirect, REDIRECT_PARAM, type PendingRedirect } from './pending-redirect';
import { resolvePendingRedirectInPlace } from './resolve-here';

/** The path a secure link opens at (secureLinkUrl). */
const LINK_PATH: '/' = '/';

/** Keep a secure link the router was sent to; null when the address holds none. */
export function catchSecureLink(location: Pick<Location, 'pathname' | 'search' | 'hash'>, replace: (url: string) => void): PendingRedirect | null {
  if (location.pathname !== LINK_PATH || !new URLSearchParams(location.search).has(REDIRECT_PARAM)) return null;
  return capturePendingRedirect(location.search, browserSessionStorage(), (rest: string): void => {
    replace(`${location.pathname}${rest === '' ? '' : `?${rest}`}${location.hash}`);
  });
}

export function useSecureLinkInAddress(): void {
  const location: Location = useLocation();
  const navigate: NavigateFunction = useNavigate();
  useEffect(() => {
    const caught: PendingRedirect | null = catchSecureLink(location, (url: string): void => { void navigate(url, { replace: true }); });
    if (caught === null) return;
    resolvePendingRedirectInPlace((path: string): void => { void navigate(path); })
      .catch((error: unknown): void => debugLog('SecureLink', 'The link could not be opened in place; sign-in will open it', error));
  }, [location, navigate]);
}

/** Mounted once, inside the router (App.tsx). */
export function SecureLinkInAddress(): null {
  useSecureLinkInAddress();
  return null;
}
