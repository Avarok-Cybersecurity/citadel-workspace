import { Home, LayoutGrid } from "lucide-react";
import { rowClass } from './selected-row';
import { ROW_HEIGHT } from './sidebar-row-layout';
import { SECTION } from './SectionHeading';
import { cn } from '@/lib/utils';
import { useSelectNode, type SelectNode } from '@/hooks/use-select-node';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { mayLeaveEditor } from '@/lib/leave-editor';
import { useConfirm } from '@/components/shared/confirm-dialog';
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
} from "@/components/ui/sidebar";
import { useLocation } from "react-router-dom";
import { APP_STORE_SECTION } from '@/lib/workspace-navigation';
import { openAppStore } from '@/lib/citadel-apps/app-store-request';

/** The two places at the top that are not a space: the workspace itself and its App Store. No heading. */
export const PlacesSection: () => JSX.Element = (): JSX.Element => {
  const confirm: ReturnType<typeof useConfirm> = useConfirm();
  const location: ReturnType<typeof useLocation> = useLocation();
  const select: SelectNode = useSelectNode();

  const params: URLSearchParams = new URLSearchParams(location.search);
  const section: string | null = params.get('section');
  const isStoreActive: boolean = section === APP_STORE_SECTION;
  const nodeId: string | null = params.get('nodeId');
  const isHome: boolean = section === null && location.pathname === '/workspace' && (nodeId === null || nodeId === WORKSPACE_ROOT_ID) && params.get('showP2P') === null;

  const handleAppsClick = async (): Promise<void> => {
    if (!(await mayLeaveEditor(confirm))) return;
    openAppStore({ kind: 'browse' });
  };

  return (
    <SidebarGroup className={SECTION} data-testid="places-section">
      <SidebarGroupContent>
        <SidebarMenu className="gap-[2px]">
          <SidebarMenuItem>
            <SidebarMenuButton isActive={isHome} aria-current={isHome ? 'page' : undefined} className={cn(rowClass(isHome), ROW_HEIGHT)} onClick={() => void select(WORKSPACE_ROOT_ID)} data-testid="sidebar-home">
              <Home className="!size-[18px]" aria-hidden="true" />
              <span>Home</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton isActive={isStoreActive} aria-current={isStoreActive ? 'page' : undefined} className={cn(rowClass(isStoreActive), ROW_HEIGHT)} onClick={() => void handleAppsClick()} data-testid="sidebar-apps">
              <LayoutGrid className="!size-[18px]" aria-hidden="true" />
              <span>Apps</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
};
