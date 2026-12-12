import { X } from 'lucide-react';
import { useSidebar } from '@/components/ui/sidebar';
import { DrawerAgentDownloadRow } from '@/components/agent-setup/TopBarAgentDownloadChip';

/**
 * The phone's navigation drawer's first row: the desktop-app suggestion the top bar has no room
 * for, and a close button. The drawer stays open while the person walks the tree, so the way back
 * to the page they chose has to be in sight, not only a tap on the dimmed page beside it.
 */
export function MobileDrawerHeader({ children = null }: { children?: React.ReactNode }): JSX.Element | null {
  const { isMobile, setOpenMobile } = useSidebar();
  if (!isMobile) return null;
  return (
    <div data-testid="mobile-drawer-header" className="flex shrink-0 items-center gap-2 border-b border-border py-[4px] pl-[8px] pr-[4px]">
      {/* Whose drawer this is (the shell passes the workspace's mark and name: the top bar cuts the name short on a phone). */}
      <div className="flex min-w-0 flex-1 flex-col gap-1">{children}<DrawerAgentDownloadRow /></div>
      <button
        type="button"
        onClick={(): void => setOpenMobile(false)}
        aria-label="Close the menu and show the page"
        data-testid="mobile-drawer-close"
        // px, not rem: the root is 14px, so h-11 would fall short of a 44px target.
        className="ml-auto inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md text-foreground hover:bg-primary-accent/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
    </div>
  );
}
