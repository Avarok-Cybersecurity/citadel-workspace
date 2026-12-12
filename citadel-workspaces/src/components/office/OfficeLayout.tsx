import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Pencil, Settings, Share2 } from "lucide-react";
import { requestSettings } from "@/lib/settings-request";
import { OfficeBreadcrumbs } from './OfficeBreadcrumbs';
import { useShareLauncher, type ShareLauncher } from '@/components/share/use-share-launcher';
import { OfficeBarContext, OfficeHeaderSlotContext, type OfficeBar, type OfficeHeaderSlot } from './office-header-slot';
import { OfficeMoreMenu, type MoreAction } from './OfficeMoreMenu';
import { NodeMemberGroup, rosterHasGroup } from './NodeMemberGroup';
import { useTopBarRoom, type BarRoom } from './use-top-bar-room';
import { TABS_SHARE_MAX } from './top-bar-room';
import type { DomainMembers } from '@/hooks/use-domain-members';

interface OfficeLayoutProps {
  title: string;
  /** The node on screen, for the breadcrumbs; null is the workspace itself. */
  nodeId: string | null;
  /** The node's members (useDomainMembers), for the group beside its name. */
  roster: DomainMembers;
  isEditing: boolean;
  onEditToggle: () => void;
  onSave?: () => void;
  children: React.ReactNode;
  canEdit: boolean;
  editDeniedReason?: string;
}

export const OfficeLayout = ({
  title,
  nodeId,
  roster,
  isEditing,
  onEditToggle,
  onSave,
  children,
  // No default. A permission prop that defaults to GRANTED hands the action to
  // anyone whose caller forgets to pass it, and the omission looks like nothing
  // at all at the call site. Both callers pass it explicitly (BaseOffice, twice);
  // required here so a third cannot arrive without deciding.
  canEdit,
  editDeniedReason,
}: OfficeLayoutProps): JSX.Element => {
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const share: ShareLauncher = useShareLauncher();
  const [trailBox, setTrailBox] = useState<HTMLElement | null>(null);
  const hasGroup: boolean = rosterHasGroup(roster);
  const room: BarRoom | null = useTopBarRoom(trailBox, title, hasGroup);
  const slot: OfficeHeaderSlot | null = useMemo(
    (): OfficeHeaderSlot | null => (headerSlot === null || room === null ? null : { element: headerSlot, room: room.tabs }),
    [headerSlot, room],
  );
  // Everything but the page's own Cancel and Save is in the one "⋯" (OfficeMoreMenu); the open tab adds its rows.
  // Direct messages are not a space's: they are in the sidebar, and "Open Messages" in search.
  const [callsSlot, setCallsSlot] = useState<HTMLElement | null>(null);
  const [tabActions, setTabActions] = useState<readonly (readonly MoreAction[])[]>([]);
  const [appsSlot, setAppsSlot] = useState<HTMLElement | null>(null);
  const [appActions, setAppActions] = useState<readonly MoreAction[]>([]);
  const bar: OfficeBar = useMemo((): OfficeBar => ({ calls: callsSlot, setTabActions, apps: appsSlot, setAppActions }), [callsSlot, appsSlot]);
  const editAction: MoreAction = {
    key: 'edit', label: 'Edit', icon: Pencil, run: onEditToggle, address: { 'data-testid': 'office-edit-content' },
    ...(canEdit ? {} : { blocked: editDeniedReason || "You don't have permission to edit this content" }),
  };
  const shareAction: MoreAction | null = nodeId === null ? null
    : { key: 'share', label: `Share ${title}`, icon: Share2, run: (): void => share.open({ kind: 'node', nodeId, name: title }) };
  const settingsAction: MoreAction = { key: 'settings', label: 'Settings', icon: Settings, run: (): void => requestSettings('profile') };
  const own: readonly MoreAction[] = [...(isEditing ? [] : [editAction]), ...(shareAction === null ? [] : [shareAction]), settingsAction];

  return (
    // The height the shell gives the page, not one worked out from the window: the shell knows about
    // its top bar, the offline banner, the keyboard and, in the solid and glass looks, the gap round
    // the sheet. A height of 100dvh - 3.5rem knew only the first, and in those looks the pane was
    // 18px taller than its panel: the composer's last row was cut off and the whole page scrolled.
    <div className="group/space h-full overflow-hidden bg-background" data-testid="office-layout">
      <div className="h-full flex flex-col">
        {/* One header of two rows, the name and the tabs: with a tab row of its own under it, the rule between the two is not drawn. */}
        <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-[18px] py-[5px] group-has-[[data-in-header=false]]/space:border-transparent max-md:gap-[4px] max-md:pl-[14px] max-md:pr-[4px]" data-surface="over" data-testid="office-header-bar" data-while-typing="slim">
          {/* The page heading is the breadcrumbs' last segment; the members sit beside it, sharing
              this box by one rule (top-bar-room.ts). Nothing is drawn until it is measured.
              Below md the bar's padding and gaps shrink for the name: at their full size it kept 45px ("Te…"). */}
          <div ref={setTrailBox} className="flex min-w-0 flex-1 items-center gap-2 max-md:gap-[4px]" data-testid="office-header-trail" data-measured={room !== null}>
            <OfficeBreadcrumbs nodeId={nodeId} current={title} currentMinPx={room?.nameMinPx ?? 0} />
            <NodeMemberGroup nodeId={nodeId} roster={roster} availablePx={room?.groupAvailablePx ?? 0} />
          </div>
          {/* What the page below moves up into this row (office-header-slot.ts); takes no room while empty. */}
          <div ref={setHeaderSlot} style={{ maxWidth: `${TABS_SHARE_MAX * 100}%` }} className="flex min-w-0 shrink items-stretch self-stretch empty:hidden" data-testid="office-header-slot" />
          <div className="flex shrink-0 items-center gap-2 max-md:gap-[4px]" data-testid="office-header-actions">
            {/* The space's call buttons, which the tab row under this bar owns (NodeTabs); empty elsewhere. */}
            <div ref={setCallsSlot} className="flex shrink-0 items-center empty:hidden" data-testid="office-header-calls" />
            {/* The space's top-bar apps (TopBarApps): buttons here on a desktop, "⋯" rows on a phone. */}
            <div ref={setAppsSlot} className="flex shrink-0 items-center empty:hidden max-md:hidden" data-testid="office-header-apps" />
            <OfficeMoreMenu groups={[own, ...tabActions, appActions]} />
            {isEditing && (
              <>
                <Button variant="ghost" className="h-[44px] min-w-[44px] max-md:px-[10px] text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground" onClick={onEditToggle} data-testid="office-cancel-edit">
                  Cancel
                </Button>
                <Button onClick={onSave} className="h-[44px] max-md:px-[10px] bg-primary text-primary-foreground hover:bg-primary/90" data-testid="office-save-content">
                  {/* "Save" on a phone; its name is "Save changes" everywhere. */}
                  <span>Save<span className="max-md:sr-only"> changes</span></span>
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto">
          <OfficeBarContext.Provider value={bar}><OfficeHeaderSlotContext.Provider value={slot}>{children}</OfficeHeaderSlotContext.Provider></OfficeBarContext.Provider>
        </div>
      </div>

      {share.dialog}
    </div>
  );
};
