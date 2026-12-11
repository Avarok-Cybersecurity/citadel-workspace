import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { MessageSquare, Pencil, Settings, Share2 } from "lucide-react";
import { SettingsModal } from "@/components/SettingsModal";
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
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
  const navigate: GuardedNavigate = useGuardedNavigate();
  const [showSettingsModal, setShowSettingsModal] = useState(false);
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
  const [callsSlot, setCallsSlot] = useState<HTMLElement | null>(null);
  const [tabActions, setTabActions] = useState<readonly (readonly MoreAction[])[]>([]);
  const bar: OfficeBar = useMemo((): OfficeBar => ({ calls: callsSlot, setTabActions }), [callsSlot]);
  const editAction: MoreAction = {
    key: 'edit', label: 'Edit', icon: Pencil, run: onEditToggle, address: { 'data-testid': 'office-edit-content' },
    ...(canEdit ? {} : { blocked: editDeniedReason || "You don't have permission to edit this content" }),
  };
  const shareAction: MoreAction | null = nodeId === null ? null
    : { key: 'share', label: `Share ${title}`, icon: Share2, run: (): void => share.open({ kind: 'node', nodeId, name: title }) };
  const messagesAction: MoreAction = { key: 'messages', label: 'Messages', icon: MessageSquare, run: (): void => void navigate('/messages'), address: { 'data-testid': 'office-messages' } };
  const settingsAction: MoreAction = { key: 'settings', label: 'Settings', icon: Settings, run: (): void => setShowSettingsModal(true) };
  const own: readonly MoreAction[] = [...(isEditing ? [] : [editAction]), ...(shareAction === null ? [] : [shareAction]), messagesAction, settingsAction];

  return (
    // The height the shell gives the page, not one worked out from the window: the shell knows about
    // its top bar, the offline banner, the keyboard and, in the solid and glass looks, the gap round
    // the sheet. A height of 100dvh - 3.5rem knew only the first, and in those looks the pane was
    // 18px taller than its panel: the composer's last row was cut off and the whole page scrolled.
    <div className="h-full overflow-hidden bg-background" data-testid="office-layout">
      <div className="h-full flex flex-col">
        <div className="flex justify-between items-center gap-2 max-md:gap-[4px] px-4 max-md:px-2 py-2 border-b border-border bg-card" data-testid="office-header-bar">
          {/* The page heading is the breadcrumbs' last segment; the members sit beside it, sharing
              this box by one rule (top-bar-room.ts). Nothing is drawn until it is measured.
              Below md the bar's padding and gaps shrink for the name: at their full size it kept 45px ("Te…"). */}
          <div ref={setTrailBox} className="flex min-w-0 flex-1 items-center gap-2 max-md:gap-[4px]" data-testid="office-header-trail" data-measured={room !== null}>
            <OfficeBreadcrumbs nodeId={nodeId} current={title} foldOnPhone={hasGroup} currentMinPx={room?.nameMinPx ?? 0} />
            <NodeMemberGroup nodeId={nodeId} roster={roster} availablePx={room?.groupAvailablePx ?? 0} />
          </div>
          {/* What the page below moves up into this row (office-header-slot.ts); takes no room while empty. */}
          <div ref={setHeaderSlot} style={{ maxWidth: `${TABS_SHARE_MAX * 100}%` }} className="flex min-w-0 shrink items-stretch self-stretch empty:hidden" data-testid="office-header-slot" />
          <div className="flex shrink-0 items-center gap-2 max-md:gap-[4px]" data-testid="office-header-actions">
            {/* The space's call buttons, which the tab row under this bar owns (NodeTabs); empty elsewhere. */}
            <div ref={setCallsSlot} className="flex shrink-0 items-center empty:hidden" data-testid="office-header-calls" />
            <OfficeMoreMenu groups={[own, ...tabActions]} />
            {isEditing && (
              <>
                <Button variant="ghost" className="h-[44px] min-w-[44px] text-foreground/80 hover:bg-primary-accent/15 hover:text-foreground" onClick={onEditToggle} data-testid="office-cancel-edit">
                  Cancel
                </Button>
                <Button onClick={onSave} className="h-[44px] bg-primary text-primary-foreground hover:bg-primary/90" data-testid="office-save-content">
                  {/* "Save" on a phone; its name is "Save Changes" everywhere. */}
                  <span>Save<span className="max-md:sr-only"> Changes</span></span>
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
      {/* Settings modal triggered from content header */}
      <SettingsModal
        open={showSettingsModal}
        onOpenChange={setShowSettingsModal}
        tab="general"
      />
    </div>
  );
};
