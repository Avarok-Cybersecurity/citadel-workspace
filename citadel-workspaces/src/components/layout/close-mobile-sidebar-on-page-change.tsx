import { useEffect, useRef, type MutableRefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { useSidebar } from '@/components/ui/sidebar';
import { keepsNavigationOpen } from '@/lib/navigation-drawer';

/**
 * Closes the mobile navigation sheet on every navigation.
 *
 * The sheet once closed as a side effect of every page mounting its own shell.
 * One shell now spans every page (WorkspaceShell), so the close is stated. A
 * change of search counts: Home, Apps, Files and every conversation in the
 * drawer change only the search, and each opened underneath the sheet. So does
 * tapping the row of the page already shown: it changes no address, and the
 * sheet stayed over the page the person asked to see. Hence the history entry's
 * key, which every navigation renews, rather than the address.
 *
 * A navigation made from the tree carries KEEP_NAVIGATION_OPEN, so walking the
 * tree on a phone keeps the drawer open even when the page itself changes.
 */
export function CloseMobileSidebarOnPageChange(): null {
  const { key, state } = useLocation();
  const { setOpenMobile } = useSidebar();
  // Read when a navigation happens, never acted on alone.
  const keep: MutableRefObject<boolean> = useRef<boolean>(false);
  keep.current = keepsNavigationOpen(state);

  useEffect(() => {
    if (!keep.current) setOpenMobile(false);
  }, [key, setOpenMobile]);

  return null;
}
