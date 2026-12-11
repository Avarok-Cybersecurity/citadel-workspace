/**
 * Everyone at one level of the tree, in a dialog: the sidebar's "View all" and the node top bar's
 * member group open this same one.
 *
 * Self-contained: it holds the edit, remove and permissions modals its rows open, so a caller only
 * says whether it is open. It does not wait for the sidebar to hear an event -- on a phone the sidebar
 * is a sheet that may not be mounted. The list is the caller's (useDomainMembers), so both callers
 * show the same people in the same order, and the title comes from the live schema (members-section-label).
 */
import { useRef, useState, type MutableRefObject } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { MemberManagementModal } from '@/components/member/MemberManagementModal';
import { MemberPermissionsDialog } from '@/components/permissions/MemberPermissionsDialog';
import { AllMembersRow } from '@/components/layout/sidebar/AllMembersRow';
import { useMemberActionBlocks } from '@/components/layout/sidebar/use-member-action-blocks';
import type { MemberActionBlocks } from '@/components/layout/sidebar/member-actions-gate';
import { useMemberChatOpener, type MemberChatOpener } from '@/components/layout/sidebar/use-member-chat-opener';
import { useMemberFilesOpener, type MemberFilesOpener } from '@/components/layout/sidebar/use-member-files-opener';
import { useRegisteredPeers } from '@/hooks/use-registered-peers';
import { useLevelName } from '@/hooks/use-level-name';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { WorkspaceMember } from '@/types/workspace-entities';

type MemberAction = 'edit' | 'remove' | 'permissions';

interface NodeMembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The level on screen; null is the workspace itself. */
  nodeId: string | null;
  members: readonly WorkspaceMember[];
  title: string;
}

interface MemberRowsProps {
  nodeId: string | null;
  members: readonly WorkspaceMember[];
  onClose: () => void;
  onAction: (member: WorkspaceMember, action: MemberAction) => void;
}

/** Mounted only while the dialog is open, so the contacts it asks for are not fetched for a closed one. */
function MemberRows({ nodeId, members, onClose, onAction }: MemberRowsProps): JSX.Element {
  const { state } = useWorkspace();
  const currentUsername: string | undefined = state.currentUser?.username;
  const { registeredPeers } = useRegisteredPeers();
  const blocks: MemberActionBlocks = useMemberActionBlocks(nodeId ?? WORKSPACE_ROOT_ID);
  const nameOfLevel: (levelId: string) => string = useLevelName();
  const openChatWith: MemberChatOpener = useMemberChatOpener(currentUsername, registeredPeers);
  const openFilesOf: MemberFilesOpener = useMemberFilesOpener(currentUsername, registeredPeers);
  // Opening a chat leaves the dialog: the chat is what the click was for.
  const withClose = (open: (() => void) | null): (() => void) | null =>
    open === null ? null : (): void => { onClose(); open(); };
  return (
    <div className="space-y-2">
      {members.map((member: WorkspaceMember) => (
        <AllMembersRow
          key={member.id}
          member={member}
          currentUsername={currentUsername}
          blocks={blocks}
          nameOfLevel={nameOfLevel}
          onManagePermissions={() => onAction(member, 'permissions')}
          onEditMember={() => onAction(member, 'edit')}
          onRemoveMember={() => onAction(member, 'remove')}
          onOpenChat={withClose(openChatWith(member))}
          onOpenFiles={withClose(openFilesOf(member))}
        />
      ))}
    </div>
  );
}

export function NodeMembersDialog({ open, onOpenChange, nodeId, members, title }: NodeMembersDialogProps): JSX.Element {
  const [acting, setActing] = useState<{ member: WorkspaceMember; action: MemberAction } | null>(null);
  // Radix returns focus only to a DialogTrigger, and both openers are plain buttons, so closing left
  // focus on nothing. The element focused when it opened gets it back.
  const opener: MutableRefObject<HTMLElement | null> = useRef<HTMLElement | null>(null);
  const rememberOpener = (): void => { opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null; };
  const returnFocus = (event: Event): void => { event.preventDefault(); opener.current?.focus(); };
  const domainId: string | undefined = nodeId ?? undefined;
  const done = (): void => setActing(null);
  // The dialog closes and the chosen modal opens in its place.
  const act = (member: WorkspaceMember, action: MemberAction): void => { onOpenChange(false); setActing({ member, action }); };
  const target: { id: string; username: string; roleId: string | undefined } | undefined = acting === null ? undefined : { id: acting.member.id, username: acting.member.username, roleId: acting.member.roleId };
  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl border-border" data-testid="node-members-dialog" onOpenAutoFocus={rememberOpener} onCloseAutoFocus={returnFocus}>
          <DialogHeader><DialogTitle className="text-foreground">{title}</DialogTitle></DialogHeader>
          <ScrollArea className="max-h-[60vh]">
            <MemberRows nodeId={nodeId} members={members} onClose={() => onOpenChange(false)} onAction={act} />
          </ScrollArea>
        </DialogContent>
      </Dialog>
      <MemberManagementModal isOpen={acting?.action === 'edit'} onClose={done} mode="edit" domainId={domainId} member={acting?.action === 'edit' ? target : undefined} />
      <MemberManagementModal isOpen={acting?.action === 'remove'} onClose={done} mode="remove" domainId={domainId} member={acting?.action === 'remove' ? target : undefined} />
      {acting?.action === 'permissions' && (
        <MemberPermissionsDialog open onClose={done} member={acting.member} domainId={nodeId ?? WORKSPACE_ROOT_ID} />
      )}
    </>
  );
}
