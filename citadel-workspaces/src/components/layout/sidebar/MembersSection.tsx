/** Sidebar section displaying workspace members, P2P peers, and conversations. */

import { MemberListBody } from './MemberListBody';
import { PendingRequestsBadge } from './PendingRequestsBadge';
import { membersSectionLabel } from './members-section-label';
import { MembersHeaderActions } from './MembersHeaderActions';
import { connectionManager } from '@/lib/connection';
import { useLocation } from "react-router-dom";
import { activeConversation, type ActiveConversation } from "./active-conversation";
import { useOpenConversation } from './use-open-conversation';
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
} from "@/components/ui/sidebar";
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useState, useEffect, useCallback } from "react";
import { useSidebarPeople, type SidebarPeople } from './use-member-dedupe';
import { ConversationsSection } from './ConversationsSection';
import { getEntityMetadata } from "@/lib/entity-type-registry";
import { peerRegistrationStore } from "@/lib/peer-registration-store";
import { GroupInviteList } from "./GroupInviteList";
import { useGroupConversations, useRegisteredPeers, useConversationPeers, useEventListener } from '@/hooks';
import { useDomainMembers } from '@/hooks/use-domain-members';
import { debugLog } from '@/lib/debug-config';
import type { WorkspaceMember } from '@/types/workspace-entities';
import { MembersSectionModals } from './MembersSectionModals';
import { START_NEW_GROUP_EVENT } from '@/lib/group-conversations/group-removal-notice';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { selfCid, type TabIdentity } from '@/lib/tab-identity';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';

export const MembersSection: () => JSX.Element = (): JSX.Element => {
  const location: ReturnType<typeof useLocation> = useLocation();
  const [showInvite, setShowInvite] = useState(false);
  const { state } = useWorkspace();
  const params: URLSearchParams = new URLSearchParams(location.search);
  const currentNodeId: string | null = params.get("nodeId");

  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showRemoveModal, setShowRemoveModal] = useState(false);
  const [selectedMember, setSelectedMember] = useState<WorkspaceMember | null>(null);
  const [showAllMembersDialog, setShowAllMembersDialog] = useState(false);
  const [showPermissionModal, setShowPermissionModal] = useState(false);
  const [permissionModalData, setPermissionModalData] = useState<{
    member: WorkspaceMember; domainId: string;
  } | null>(null);
  const [showPeerDiscovery, setShowPeerDiscovery] = useState(false);
  const [showPendingRequests, setShowPendingRequests] = useState(false);
  const [pendingRequestCount, setPendingRequestCount] = useState(0);
  const [showCreateGroupDialog, setShowCreateGroupDialog] = useState(false);
  // A group that ended because its owner left offers to start a new one (group-removal-notice).
  useEventListener(START_NEW_GROUP_EVENT, (): void => setShowCreateGroupDialog(true));

  const { groups: groupConversations, createGroup } = useGroupConversations();
  const { registeredPeers } = useRegisteredPeers();
  const { peersWithConversations, conversationsLoaded } = useConversationPeers({ registeredPeers });
  const me: TabIdentity | null = useTabIdentity();

  const updatePendingCount: () => Promise<void> = useCallback(async (): Promise<void> => {
    const count: number = await peerRegistrationStore.getPendingCount();
    setPendingRequestCount(count);
  }, []);

  useEffect(() => {
    updatePendingCount().catch((err: unknown) => debugLog('MembersSection', 'Failed to update pending count:', err));
  }, [updatePendingCount]);

  useEventListener('peer-requests:updated', () => {
    updatePendingCount().catch((err: unknown) => debugLog('MembersSection', 'Failed to update pending count:', err));
  });

  useEventListener('open-pending-requests-modal', () => { setShowPendingRequests(true); });

  // No node selected is the workspace view, whose members are the root's.
  const activeDomainId: string = currentNodeId ?? WORKSPACE_ROOT_ID;
  const { members, isLoadingMembers, membersUnavailable, membersHidden } = useDomainMembers(activeDomainId);
  // One row per person: a member carries their chat; Conversations holds the rest (use-member-dedupe.ts).
  const people: SidebarPeople = useSidebarPeople({
    members, contacts: registeredPeers, chats: peersWithConversations, groups: groupConversations,
    currentUsername: state.currentUser?.username, selfCid: selfCid(me, connectionManager.getConnectionInfo()) ?? null,
  });

  const handleEditMember = (m: WorkspaceMember): void => { setSelectedMember(m); setShowEditModal(true); };
  const handleRemoveMember = (m: WorkspaceMember): void => { setSelectedMember(m); setShowRemoveModal(true); };
  // The level on screen: this member's permissions THERE are what the editor is about.
  const handleManagePermissions = (member: WorkspaceMember): void => {
    setPermissionModalData({ member, domainId: activeDomainId });
    setShowPermissionModal(true);
  };

  // Which row to mark as the one on screen. Derived from the route rather than
  // held as state, so it cannot drift from what is actually rendered.
  const active: ActiveConversation = activeConversation(location.pathname, location.search);

  const handlePeerClick: (cid: string, username: string) => Promise<void> = useOpenConversation();

  const getLocationText = (): string => {
    const node: DomainNode | undefined = currentNodeId ? state.nodes[currentNodeId] : undefined;
    return membersSectionLabel({
      entityLabel: node ? getEntityMetadata(node.entity_type).label : undefined,
    });
  };

  return (
    <>
      <SidebarGroup className="flex-shrink-0 min-h-[4rem] mb-4">
        <div className="flex items-center justify-between gap-2 px-3 mb-2">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarGroupLabel className="text-primary-accent font-semibold m-0 px-0 min-w-0 shrink truncate" title={getLocationText()}>
              {getLocationText().toUpperCase()}
            </SidebarGroupLabel>
            <PendingRequestsBadge count={pendingRequestCount} onOpen={() => setShowPendingRequests(true)} />
          </div>
          <MembersHeaderActions
            onDiscover={() => setShowPeerDiscovery(true)}
            onInvite={() => setShowInvite(true)}
            onAddMember={() => setShowAddModal(true)}
            domainId={activeDomainId}
          />
        </div>
        <SidebarGroupContent>
          <ScrollArea className="max-h-[30vh]">
            <SidebarMenu>
              <MemberListBody
                isLoading={isLoadingMembers}
                activeDomainId={activeDomainId}
                rows={people.members}
                total={people.allMembers.length}
                activePeerCid={active.peerCid}
                peerCount={registeredPeers.length}
                contacts={registeredPeers}
                membersUnavailable={membersUnavailable}
                membersHidden={membersHidden}
                currentUsername={state.currentUser?.username}
                onEditMember={handleEditMember}
                onRemoveMember={handleRemoveMember}
                onManagePermissions={handleManagePermissions}
                onShowAllMembers={() => setShowAllMembersDialog(true)}
              />
            </SidebarMenu>
          </ScrollArea>

        </SidebarGroupContent>
      </SidebarGroup>

      {/* Shown when there is anyone to talk to, not once a conversation already
          exists. The only control that opens the create-group dialog lives in
          here, so gating on conversations meant nobody could create their FIRST
          group: you needed a conversation to get the button that starts one.
          Still hidden with no peers at all -- a create-group dialog with nobody
          to add is a dead end, and offering it is worse than not. */}
      <GroupInviteList />
      {(registeredPeers.length > 0 || groupConversations.length > 0) && (
        <ConversationsSection
          rows={people.conversations}
          noneAtAll={conversationsLoaded && peersWithConversations.length === 0 && groupConversations.length === 0}
          active={active}
          onOpenPeer={(cid: bigint, username: string) => void handlePeerClick(cid.toString(), username)}
          onNewGroup={() => setShowCreateGroupDialog(true)}
        />
      )}

      <MembersSectionModals
        currentNodeId={currentNodeId}
        currentUsername={state.currentUser?.username}
        members={people.allMembers.map((row) => row.member)}
        unreadOf={(username: string) => people.allMembers.find((row) => row.member.username === username)?.unread ?? 0}
        registeredPeers={registeredPeers}
        locationText={getLocationText()}
        showAddModal={showAddModal}
        showEditModal={showEditModal}
        showRemoveModal={showRemoveModal}
        showAllMembersDialog={showAllMembersDialog}
        showPermissionModal={showPermissionModal}
        showPeerDiscovery={showPeerDiscovery}
        showPendingRequests={showPendingRequests}
        showCreateGroupDialog={showCreateGroupDialog}
        selectedMember={selectedMember}
        permissionModalData={permissionModalData}
        onSetShowAddModal={setShowAddModal}
        onSetShowEditModal={setShowEditModal}
        onSetShowRemoveModal={setShowRemoveModal}
        onSetShowAllMembersDialog={setShowAllMembersDialog}
        onSetShowPermissionModal={setShowPermissionModal}
        showInvite={showInvite}
        onSetShowInvite={setShowInvite}
        workspaceName={state.workspace?.name || 'this workspace'}
        serverAddress={connectionManager.getConnectionInfo()?.serverAddress}
        onSetShowPeerDiscovery={setShowPeerDiscovery}
        onSetShowPendingRequests={setShowPendingRequests}
        onSetShowCreateGroupDialog={setShowCreateGroupDialog}
        onClearSelectedMember={() => setSelectedMember(null)}
        onClearPermissionModalData={() => setPermissionModalData(null)}
        onEditMember={handleEditMember}
        onRemoveMember={handleRemoveMember}
        onManagePermissions={handleManagePermissions}
        onCreateGroup={createGroup}
      />

    </>
  );
};
