import { useEffect, useRef, type MutableRefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { useSidebar } from '@/components/ui/sidebar';
import { keepsNavigationOpen } from '@/lib/navigation-drawer';

/**
 * Closes the mobile navigation sheet when the address changes.
 *
 * The sheet once closed as a side effect of every page mounting its own shell.
 * One shell now spans every page (WorkspaceShell), so the close is stated. A
 * change of search counts: Home, Apps, Files and every conversation in the
 * drawer change only the search, and each opened underneath the sheet.
 *
 * A navigation made from the tree carries KEEP_NAVIGATION_OPEN, so walking the
 * tree on a phone keeps the drawer open even when the page itself changes.
 */
export function CloseMobileSidebarOnPageChange(): null {
  const { pathname, search, state } = useLocation();
  const { setOpenMobile } = useSidebar();
  // Read for a change of address, never acted on alone.
  const keep: MutableRefObject<boolean> = useRef<boolean>(false);
  keep.current = keepsNavigationOpen(state);

  useEffect(() => {
    if (!keep.current) setOpenMobile(false);
  }, [pathname, search, setOpenMobile]);

  return null;
}
