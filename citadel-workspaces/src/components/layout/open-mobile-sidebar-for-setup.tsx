import { useEffect, useSyncExternalStore } from 'react';
import { useSidebar } from '@/components/ui/sidebar';
import { setupRequest, type SetupRequest } from '@/lib/home/setup-requests';

/**
 * Opens the phone's navigation drawer when Home asks for a setup step (setup-requests.ts): the
 * dialogs for "new space" and "invite" belong to the sidebar, which on a phone is mounted only
 * while its drawer is open. Once open, the sidebar takes the request and opens the dialog, the
 * same one its own "+" opens. On a desktop the sidebar is always mounted and this does nothing.
 */
export function OpenMobileSidebarForSetup(): null {
  const { isMobile, setOpenMobile } = useSidebar();
  const asked: SetupRequest | null = useSyncExternalStore(setupRequest.subscribe, setupRequest.get);
  useEffect((): void => {
    if (asked !== null && isMobile) setOpenMobile(true);
  }, [asked, isMobile, setOpenMobile]);
  return null;
}
