import { useEffect, useRef, useSyncExternalStore } from 'react';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { peekPendingRedirect, subscribePendingRedirect, type PendingRedirect } from '@/lib/share/pending-redirect';

/** The waiting link's token: a string, so React compares snapshots by value. */
function pendingToken(): string | null {
  return peekPendingRedirect(browserSessionStorage())?.token ?? null;
}

/**
 * A secure link opened by a visitor who is not signed in lands here, on the landing page: open
 * sign-in once per link, and fill the link's server into the join wizard for a visitor with no
 * account there yet. The link itself waits in storage until a session resolves it (resolve-here.ts).
 * A link caught after this page opened (clicked inside the app, use-secure-link-in-address.ts) is
 * heard of as it is kept, not only read as the page opens.
 */
export function usePendingRedirectSignIn(startLogin: () => void, fillServer: (address: string) => void): void {
  const actedOn: React.MutableRefObject<string | null> = useRef<string | null>(null);
  const token: string | null = useSyncExternalStore(subscribePendingRedirect, pendingToken);
  useEffect(() => {
    if (token === null || actedOn.current === token) return;
    const pending: PendingRedirect | null = peekPendingRedirect(browserSessionStorage());
    if (pending === null) return;
    actedOn.current = token;
    fillServer(pending.server);
    startLogin();
  }, [token, startLogin, fillServer]);
}
