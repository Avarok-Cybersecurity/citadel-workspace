/**
 * The App Store's door on every signed-in route. A request to open it (the sidebar, Settings, an
 * app zone, a space's "+", a chat, an app link) moves to the store page and records where from,
 * so the page can offer that place and go back to it. App links are taken here: the one captured
 * at boot before sign-in (once, now that a session is up) and one followed inside the app from
 * chat or a document. A link for another workspace server is not opened here.
 */
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { browserSessionStorage } from '@/lib/chat/draft-handoff';
import { readAppLinkParams, takeAppLink, APP_LINK_PATH, APP_PARAM, type AppLink } from '@/lib/citadel-apps/app-link';
import { APP_LINK_KEYS } from '@/lib/citadel-apps/app-link-capture';
import { arrived, openAppStore, useStoreVisit, type StoreVisit } from '@/lib/citadel-apps/app-store-request';
import { appStoreHref } from '@/lib/citadel-apps/store/store-location';
import { thisTabsServer } from '@/lib/share/resolve-here';
import { sessionIsOnServer } from '@/lib/sessions/same-server';

/** Open the store on `link`, unless it names another workspace server. */
export async function openLinkHere(link: AppLink, server: () => Promise<string | null>, refuse: (other: string) => void): Promise<void> {
  if (link.server !== null) {
    const here: string | null = await server();
    if (here === null || !sessionIsOnServer({ server_address: here }, link.server)) { refuse(link.server); return; }
  }
  openAppStore({ kind: 'link', link });
}

const refuseOtherServer = (other: string): void => {
  toast.error('This app link is for another workspace', { description: `It belongs to the workspace at ${other}. Sign in to an account there to open it.` });
};

export function AppStoreHost(): null {
  const visit: StoreVisit | null = useStoreVisit();
  const location: ReturnType<typeof useLocation> = useLocation();
  const navigate: ReturnType<typeof useNavigate> = useNavigate();

  // The link this tab arrived with, kept through sign-in: taken once, here.
  useEffect(() => {
    const link: AppLink | null = takeAppLink(browserSessionStorage());
    if (link !== null) void openLinkHere(link, thisTabsServer, refuseOtherServer);
  }, []);

  // A link followed inside the app: its keys leave the address, and it opens the store.
  useEffect(() => {
    const params: URLSearchParams = new URLSearchParams(location.search);
    if (location.pathname !== APP_LINK_PATH || !params.has(APP_PARAM)) return;
    const link: AppLink | null = readAppLinkParams(params);
    for (const key of APP_LINK_KEYS) params.delete(key);
    const rest: string = params.toString();
    void navigate(`${location.pathname}${rest === '' ? '' : `?${rest}`}`, { replace: true });
    if (link !== null) void openLinkHere(link, thisTabsServer, refuseOtherServer);
  }, [location.search, location.pathname, navigate]);

  // A new request: go to the store, remembering the place it was asked from.
  useEffect(() => {
    if (visit === null || visit.returnTo !== null) return;
    const here: string = `${location.pathname}${location.search}`;
    const fromNodeId: string | null = new URLSearchParams(location.search).get('nodeId');
    const store: string = appStoreHref(location.pathname === '/workspace' ? location.search : '');
    arrived(visit, here === store ? '/workspace' : here, fromNodeId);
    // Navigated even when it is already shown: that is what closes a phone's drawer over it. Replaced, so Back is unmoved.
    void navigate(store, { replace: here === store });
  }, [visit, location.pathname, location.search, navigate]);

  return null;
}
