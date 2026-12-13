/**
 * The sidebar's people, one row each (owner-approved design, revision 2): the real member rows and
 * the real Conversations section, fed by the real planner (use-member-dedupe.ts). The input is
 * fixtures; nothing that draws or decides is replaced.
 *
 * - sidebar-people: you; a contact member with 99+ unread, access from another level and the longest name; a member
 *   you have never messaged; an older chat; then Conversations with a non-member chat, a group and a
 *   contact who is not a member and has no messages.
 * - sidebar-people-forty: forty members, five shown, "View all 40 members".
 * - sidebar-people-names: a sixteen-character name beside a single-digit badge, and a bracketed suffix.
 * - sidebar-people-via: everyone, you included, has access through the workspace.
 * - sidebar-people-none: no conversation anywhere, so Conversations says so.
 */
import { MemoryRouter } from 'react-router-dom';
import { SidebarProvider, SidebarGroup, SidebarGroupContent, SidebarMenu } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { SECTION } from '@/components/layout/sidebar/SectionHeading';
import { MemberListItems } from '@/components/layout/sidebar/MemberListItems';
import { ConversationsSection } from '@/components/layout/sidebar/ConversationsSection';
import { membersToShow, sidebarPeople } from '@/components/layout/sidebar/use-member-dedupe';
import { useIsMobile } from '@/hooks/use-mobile';
import { createDefaultRoles } from '@/types/group';

const NOOP = () => {};
const OPEN_NOTHING = () => null;
const ME = 'thomas';

const member = (username, displayName, role, accessVia) => ({ id: username, username, displayName, role, accessVia, isOnline: true, banned: false, createdAt: 0, updatedAt: 0 });
const contact = (cid, username, displayName, isConnected) => ({ cid, username, displayName, isOnline: true, isConnected, connectionPath: null });
const chat = (c, unreadCount, lastMessageTime) => ({
  peerCid: c.cid, peerUsername: c.username, peerDisplayName: c.displayName, isOnline: c.isOnline, isConnected: c.isConnected, connectionPath: null, unreadCount, lastMessageTime,
});
const groupMember = (username, i) => ({ cid: BigInt(i + 1), username, roleId: i === 0 ? 'owner' : 'member', joinedAt: 0 });
const group = (id, name, unreadCount, lastMessageTime) => ({
  id, name, ownerId: 1n, members: [ME, 'alejandro', 'zed'].map(groupMember), settings: { defaultRoleId: 'member', roles: createDefaultRoles() }, unreadCount, lastMessageTime,
});

const ALEJANDRO = contact('2', 'alejandro', 'Alejandro Torres-Villanueva de la Fuente', true);
const MOBILE = contact('4', 'thomas-mobile', 'Thomas Braun (Mobile)', false);
const ZED = contact('6', 'zed', 'Zed Kim', true);
const ROSA = contact('7', 'rosa', 'Rosa Lim', false);

function Sidebar({ people, noneAtAll }) {
  return (
    <MemoryRouter>
      <ConfirmDialogProvider>
      <SidebarProvider>
        <TooltipProvider delayDuration={0}>
          {/* Nested as MembersSection nests it: the two sections share an edge only inside the same groups. */}
          <div className="px-[8px]" style={{ width: 'var(--harness-sidebar, 256px)', margin: 16 }} data-testid="sidebar-people">
            <SidebarGroup className={SECTION}><SidebarGroupContent><SidebarMenu className="gap-[2px]">
              <MemberListItems
                rows={people.members} total={people.allMembers.length} activePeerCid="4"
                blocks={{ managePermissions: null, changeRole: null, remove: null }} nameOfLevel={(id) => id}
                openChatWith={(m) => () => { window.__openedChat = m.username; }} openFilesOf={OPEN_NOTHING}
                onEditMember={NOOP} onRemoveMember={NOOP} onManagePermissions={NOOP} onShowAllMembers={NOOP}
              />
            </SidebarMenu></SidebarGroupContent></SidebarGroup>
            <ConversationsSection rows={people.conversations} noneAtAll={noneAtAll} active={{ peerCid: null, groupId: null }} onOpenPeer={NOOP} onNewGroup={NOOP} />
          </div>
        </TooltipProvider>
      </SidebarProvider>
      </ConfirmDialogProvider>
    </MemoryRouter>
  );
}

function SidebarPeople() {
  const people = sidebarPeople({
    members: [
      member(ME, 'Thomas Braun', 'owner'), member('john', 'John Doe', 'member'),
      member('alejandro', ALEJANDRO.displayName, 'admin', 'Engineering'), member('thomas-mobile', MOBILE.displayName, 'member'),
    ],
    contacts: [ALEJANDRO, MOBILE, ZED, ROSA],
    chats: [chat(ALEJANDRO, 120, 900), chat(MOBILE, 0, 500), chat(ZED, 1, 700)],
    groups: [group('design-sync', 'Design sync', 2, 800)],
    currentUsername: ME, selfCid: 1n,
  }, membersToShow(useIsMobile()));
  return <Sidebar people={people} noneAtAll={false} />;
}

function SidebarPeopleNames() {
  const torres = contact('2', 'alejandro', 'Alejandro Torres', true);
  const people = sidebarPeople({
    members: [
      member(ME, 'Thomas Braun', 'owner'), member('alejandro', torres.displayName, 'admin'),
      member('thomas-mobile', MOBILE.displayName, 'member'),
    ],
    contacts: [torres, MOBILE, ZED],
    chats: [chat(torres, 3, 900), chat(MOBILE, 0, 500), chat(ZED, 1, 700)],
    groups: [group('design-sync', 'Design sync', 2, 800)],
    currentUsername: ME, selfCid: 1n,
  }, membersToShow(useIsMobile()));
  return <Sidebar people={people} noneAtAll={false} />;
}

function SidebarPeopleVia() {
  const people = sidebarPeople({
    members: [
      member(ME, 'Thomas Braun', 'member', 'Avarok'), member('alejandro', 'Alejandro Torres', 'admin', 'Avarok'),
      member('john', 'John Doe', 'member', 'Avarok'), member('ada', 'Ada Lovelace', 'member', 'Avarok'), member('thomas-mobile', MOBILE.displayName, 'member', 'Avarok'),
    ],
    contacts: [MOBILE, ZED], chats: [chat(MOBILE, 0, 500), chat(ZED, 1, 700)],
    groups: [group('design-sync', 'Design sync', 2, 800)],
    currentUsername: ME, selfCid: 1n,
  }, membersToShow(useIsMobile()));
  return <Sidebar people={people} noneAtAll={false} />;
}

function SidebarPeopleForty() {
  const members = [member(ME, 'Thomas Braun', 'owner'), ...Array.from({ length: 39 }, (_, i) => member(`person${i}`, `Person ${i}`, 'member'))];
  const people = sidebarPeople({ members, contacts: [], chats: [], groups: [], currentUsername: ME, selfCid: 1n }, membersToShow(useIsMobile()));
  return <Sidebar people={people} noneAtAll />;
}

function SidebarPeopleNone() {
  const people = sidebarPeople({
    members: [member(ME, 'Thomas Braun', 'owner'), member('thomas-mobile', MOBILE.displayName, 'member')],
    contacts: [MOBILE], chats: [], groups: [], currentUsername: ME, selfCid: 1n,
  }, membersToShow(useIsMobile()));
  return <Sidebar people={people} noneAtAll />;
}

export const SIDEBAR_PEOPLE_SCENARIOS = { 'sidebar-people': SidebarPeople, 'sidebar-people-names': SidebarPeopleNames, 'sidebar-people-via': SidebarPeopleVia, 'sidebar-people-forty': SidebarPeopleForty, 'sidebar-people-none': SidebarPeopleNone };
