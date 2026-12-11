/**
 * MembersSectionModals Component
 *
 * Renders all modal/dialog components used by MembersSection:
 * - MemberManagementModal (add/edit/remove)
 * - All Members Dialog (NodeMembersDialog, shared with the node top bar)
 * - MemberPermissionsDialog (one member's permissions at the level on screen)
 * - PeerDiscoveryModal
 * - PendingRequestsModal
 * - CreateGroupDialog
 */

import { InviteToWorkspaceDialog } from '@/components/workspace/InviteToWorkspaceDialog';
import { MemberManagementModal } from "@/components/member/MemberManagementModal";
import { NodeMembersDialog } from "@/components/member/NodeMembersDialog";
import { MemberPermissionsDialog } from "@/components/permissions/MemberPermissionsDialog";
import { PeerDiscoveryModal } from "@/components/p2p/PeerDiscoveryModal";
import { PendingRequestsModal } from "@/components/p2p/PendingRequestsModal";
import { CreateGroupDialog } from "@/components/chat/CreateGroupDialog";
import type { WorkspaceMember } from '@/types/workspace-entities';
import type { RegisteredPeer } from '@/hooks/use-registered-peers';
import { useGuardedNavigate, type GuardedNavigate } from '@/hooks/use-guarded-navigate';
import type { MemberRow } from './use-member-dedupe';
interface MembersSectionModalsProps {
  currentNodeId: string | null;
  currentUsername?: string;
  /** Every member's row, in the sidebar's order: the planner's (use-member-dedupe.ts). */
  memberRows: readonly MemberRow[];
  registeredPeers: RegisteredPeer[];
  locationText: string;
  // Modal visibility
  showAddModal: boolean;
  showEditModal: boolean;
  showRemoveModal: boolean;
  showAllMembersDialog: boolean;
  showPermissionModal: boolean;
  showPeerDiscovery: boolean;
  showInvite: boolean;
  onSetShowInvite: (open: boolean) => void;
  workspaceName: string;
  serverAddress: string | undefined;
  showPendingRequests: boolean;
  showCreateGroupDialog: boolean;
  // Modal data
  selectedMember: WorkspaceMember | null;
  permissionModalData: { member: WorkspaceMember; domainId: string } | null;
  // Callbacks
  onSetShowAddModal: (v: boolean) => void;
  onSetShowEditModal: (v: boolean) => void;
  onSetShowRemoveModal: (v: boolean) => void;
  onSetShowAllMembersDialog: (v: boolean) => void;
  onSetShowPermissionModal: (v: boolean) => void;
  onSetShowPeerDiscovery: (v: boolean) => void;
  onSetShowPendingRequests: (v: boolean) => void;
  onSetShowCreateGroupDialog: (v: boolean) => void;
  onClearSelectedMember: () => void;
  onClearPermissionModalData: () => void;
  onCreateGroup: (name: string, members: Array<{ cid: string; username: string; roleId: string }>) => Promise<string>;
}

export function MembersSectionModals({
  currentNodeId,
  currentUsername,
  memberRows,
  registeredPeers,
  locationText,
  showAddModal, showEditModal, showRemoveModal,
  showAllMembersDialog, showPermissionModal, showPeerDiscovery,
  showInvite, onSetShowInvite, workspaceName, serverAddress,
  showPendingRequests, showCreateGroupDialog,
  selectedMember, permissionModalData,
  onSetShowAddModal, onSetShowEditModal, onSetShowRemoveModal,
  onSetShowAllMembersDialog, onSetShowPermissionModal, onSetShowPeerDiscovery,
  onSetShowPendingRequests, onSetShowCreateGroupDialog,
  onClearSelectedMember, onClearPermissionModalData,
  onCreateGroup,
}: MembersSectionModalsProps): JSX.Element {
  const navigate: GuardedNavigate = useGuardedNavigate();
  // Leaving the workspace view unmounts the editor, so ask first -- as every
  // other navigation out of the sidebar does.
  const openDirectory = async (): Promise<void> => {
    onSetShowPeerDiscovery(false);
    await navigate('/directory');
  };
  // Open it: every other way into a group navigates; this one did not.
  const createAndOpenGroup = async (...args: Parameters<MembersSectionModalsProps['onCreateGroup']>): Promise<void> => {
    const groupId: string = await onCreateGroup(...args);
    if (groupId) await navigate(`/groups/${groupId}`);
  };
  return (
    <>
      <MemberManagementModal isOpen={showAddModal} onClose={() => onSetShowAddModal(false)} mode="add" domainId={currentNodeId ?? undefined} />
      <MemberManagementModal isOpen={showEditModal} onClose={() => { onSetShowEditModal(false); onClearSelectedMember(); }} mode="edit" domainId={currentNodeId ?? undefined} member={selectedMember ? { id: selectedMember.id, username: selectedMember.username, roleId: selectedMember.roleId } : undefined} />
      <MemberManagementModal isOpen={showRemoveModal} onClose={() => { onSetShowRemoveModal(false); onClearSelectedMember(); }} mode="remove" domainId={currentNodeId ?? undefined} member={selectedMember ? { id: selectedMember.id, username: selectedMember.username, roleId: selectedMember.roleId } : undefined} />

      <NodeMembersDialog open={showAllMembersDialog} onOpenChange={onSetShowAllMembersDialog} nodeId={currentNodeId} people={{ rows: memberRows, contacts: registeredPeers }} title={locationText} />

      {permissionModalData && <MemberPermissionsDialog open={showPermissionModal} onClose={() => { onSetShowPermissionModal(false); onClearPermissionModalData(); }} member={permissionModalData.member} domainId={permissionModalData.domainId} />}
      <PeerDiscoveryModal isOpen={showPeerDiscovery} onClose={() => onSetShowPeerDiscovery(false)} onOpenDirectory={() => void openDirectory()} />
      <PendingRequestsModal isOpen={showPendingRequests} onClose={() => onSetShowPendingRequests(false)} />
      <CreateGroupDialog open={showCreateGroupDialog} onOpenChange={onSetShowCreateGroupDialog} availablePeers={registeredPeers.map(p => ({ cid: p.cid, username: p.username, isOnline: p.isOnline }))} currentUsername={currentUsername || 'User'} onCreateGroup={createAndOpenGroup} />
      <InviteToWorkspaceDialog
        open={showInvite}
        onOpenChange={onSetShowInvite}
        workspaceName={workspaceName}
        serverAddress={serverAddress}
      />
    </>
  );
}
