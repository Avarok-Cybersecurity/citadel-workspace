/**
 * What each gate looks at. A scenario supplies INPUT to a real component; it never replaces one.
 */
import { MemoryRouter } from 'react-router-dom';
import { SidebarProvider, SidebarMenu } from '@/components/ui/sidebar';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MemberListItems } from '@/components/layout/sidebar/MemberListItems';
import { membersToShow, sidebarPeople } from '@/components/layout/sidebar/use-member-dedupe';
import { useIsMobile } from '@/hooks/use-mobile';
import { SIDEBAR_PEOPLE_SCENARIOS } from './scenarios-sidebar-people.jsx';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { ChatDropTarget } from '@/components/p2p/ChatDropTarget';
import { dropUnavailableReason } from '@/components/p2p/drop-unavailable';
import { P2PChat } from '@/components/p2p/P2PChat';
import { MessageList } from '@/components/chat/pane/MessageList';
import { authored } from '@/lib/chat/transport/peer-history';
import { NODE_CHAT_SCENARIOS } from './scenarios-node-chat.jsx';
import { SEEN_BY_SCENARIOS } from './scenarios-seen-by.jsx';
import { MOBILE_CHROME_SCENARIOS } from './scenarios-mobile-chrome.jsx';
import { NOTICE_SCENARIOS } from './scenarios-notices.jsx';
import { CHAT_UX_SCENARIOS } from './scenarios-chat-ux.jsx';
import { SEND_SCENARIOS } from './scenarios-optimistic-send.jsx';
import { LINK_DOWN_SCENARIOS } from './scenarios-link-down.jsx';
import { NoApps } from './no-apps.jsx';
import { CHAT_LINK_SCENARIOS } from './scenarios-chat-links.jsx';
import { LINK_CARD_SCENARIOS } from './scenarios-link-cards.jsx';
import { DEFAULT_FREQUENT } from '@/lib/reactions/emoji-usage';
import { SCRATCHPAD_SCENARIOS } from './scenarios-scratchpad.jsx';
import { PEOPLE_SCENARIOS } from './scenarios-people.jsx';
import { OVERLAY_SCENARIOS } from './scenarios-overlays.jsx';
import { SPACING_SCENARIOS } from './scenarios-spacing.jsx';
import { SCREEN_SCENARIOS } from './scenarios-screens.jsx';
import { AVATAR_GROUP_SCENARIOS } from './scenarios-avatar-group.jsx';
import { NODE_BAR_SCENARIOS } from './scenarios-node-bar.jsx';
import { NODE_BAR_APPS_SCENARIOS } from './scenarios-node-bar-apps.jsx';
import { SIDEBAR_SCENARIOS } from './scenarios-sidebar.jsx';
import { AT_REST_SCENARIOS } from './scenarios-at-rest.jsx';
import { PERMISSION_SCENARIOS } from './scenarios-permissions.jsx';
import { FILE_MANAGER_SCENARIOS } from './scenarios-file-manager.jsx';
import { SHARE_SCENARIOS } from './scenarios-share.jsx';
import { RIBBON_SCENARIOS } from './scenarios-ribbons.jsx';
import { NETWORK_PATH_SCENARIOS } from './scenarios-network-path.jsx';
import { VOLUNTEER_SCENARIOS } from './scenarios-volunteer.jsx';
import { NEW_FEATURES_SCENARIOS } from './scenarios-new-features.jsx';
import { WHATS_NEW_ACCOUNT_SCENARIOS } from './scenarios-whats-new-account.jsx';
import { APP_TOOLBAR_SCENARIOS } from './scenarios-app-toolbar.jsx';
import { PEER_CONSENT_SCENARIOS } from './scenarios-peer-consent.jsx';
import { SIGN_IN_SCENARIOS } from './scenarios-sign-in.jsx';
import { RECOVERY_SCENARIOS } from './scenarios-recovery.jsx';
import { CHAT_FILE_SCENARIOS } from './scenarios-chat-files.jsx';
import { PHOTO_SCENARIOS } from './scenarios-photos.jsx';
import { ACCOUNT_SWITCH_SCENARIOS } from './scenarios-account-switch.jsx';
import { DETACHED_SCENARIOS } from './scenarios-detached.jsx';
import { PEER_IDENTITY_SCENARIOS } from './scenarios-peer-identity.jsx';
import { REMOVED_CONTACTS_SCENARIOS } from './scenarios-removed-contacts.jsx';
import { CHAT_HEADER_SCENARIOS } from './scenarios-chat-header.jsx';
import { CALL_HEADER_SCENARIOS, sharingContext } from './scenarios-call-header.jsx';
import { CallContext } from '@/lib/call/call-context';
import { SERVER_FILE_SCENARIOS } from './scenarios-server-files.jsx';
import { NODE_TAB_SCENARIOS } from './scenarios-node-tabs.jsx';
import { CALENDAR_SCENARIOS } from './scenarios-calendar.jsx';
import { CALENDAR_CHANGE_SCENARIOS } from './scenarios-calendar-changes.jsx';
import { CALENDAR_TEAM_SCENARIOS } from './scenarios-calendar-teams.jsx';
import { CALENDAR_HOME_SCENARIOS } from './scenarios-calendar-home.jsx';
import { CALENDAR_INSTALL_SCENARIOS } from './scenarios-calendar-install.jsx';
import { APP_STORE_SCENARIOS } from './scenarios-app-store.jsx';
import { CALENDAR_CHAT_SCENARIOS } from './scenarios-calendar-chat.jsx';
import { BILLING_SCENARIOS } from './scenarios-billing.jsx';
import { APP_SETTINGS_SCENARIOS } from './scenarios-app-settings.jsx';
import { FILE_OPENER_SCENARIOS } from './scenarios-file-openers.jsx';
import { SAVED_FILE_SCENARIOS } from './scenarios-saved-file.jsx';
import { RECENTLY_OPENED_SCENARIOS } from './scenarios-recently-opened.jsx';
import { OUTAGE_SCENARIOS } from './scenarios-outage.jsx';
import { RECOVERY_ROUTE_SCENARIOS } from './scenarios-recovery-route.jsx';
import { PAGE_NOTICE_SCENARIOS } from './scenarios-page-notices.jsx';
import { UPLOAD_TOAST_SCENARIOS } from './scenarios-upload-toast.jsx';
import { WAKE_LINK_SCENARIOS } from './scenarios-wake-link.jsx';
import { APP_OVERFLOW_SCENARIOS } from './scenarios-app-overflow.jsx';
import { REFRESH_SCENARIOS } from './scenarios-refresh.jsx';
import { CLAIM_CODE_SCENARIOS } from './scenarios-claim-code.jsx';
import { INSTALL_REFUSED_SCENARIOS } from './scenarios-install-refused.jsx';
import { PUSH_SCENARIOS } from './scenarios-push.jsx';
import { WAKE_DISPLAY_SCENARIOS } from './scenarios-wake-display.jsx';
import { REPORT_A_BUG_SCENARIOS } from './scenarios-report-a-bug.jsx';
import { AGENT_CHIP_SCENARIOS } from './scenarios-agent-chip.jsx';
import { DEVICE_PAIRING_SCENARIOS } from './scenarios-device-pairing.jsx';
import { MOBILE_APP_SCENARIOS } from './scenarios-mobile-app.jsx';
import { LOOK_SCENARIOS } from './scenarios-look.jsx';
import { SPACE_DAY_SCENARIOS } from './scenarios-space-day.jsx';
import { ABOUT_SCENARIOS } from './scenarios-about.jsx';
import { SETTINGS_SCENARIOS } from './scenarios-settings.jsx';
import { PUBLISHING_SCENARIOS } from './scenarios-publishing.jsx';
import { NETWORK_SETTINGS_SCENARIOS } from './scenarios-network-settings.jsx';
import { NETWORK_MAP_SCENARIOS } from './scenarios-network-map.jsx';
import { FIRST_SCREEN_SCENARIOS } from './scenarios-first-screen.jsx';
import { FIRST_SCREEN_NOTICE_SCENARIOS } from './scenarios-first-screen-notices.jsx';
import { REMOVE_ACCOUNT_SCENARIOS } from './scenarios-remove-account.jsx';
import { DESKTOP_SCENARIOS } from './scenarios-desktop.jsx';
import { DESKS_SCENARIOS } from './scenarios-desks.jsx';
import { START_BAR_SCENARIOS } from './scenarios-start-bars.jsx';
import { WINDOW_PEOPLE_SCENARIOS } from './scenarios-window-people.jsx';
import { DESKTOP_TAB_SCENARIOS } from './scenarios-desktop-tab.jsx';
import { CONNECTION_SCENARIOS } from './scenarios-connection.jsx';
import { UPDATE_BANNER_SCENARIOS } from './scenarios-update-banner.jsx';

const person = (username, role, title) => ({
  id: username, username, displayName: username[0].toUpperCase() + username.slice(1), role, title, isOnline: true,
});

const OPEN_NOTHING = () => null;
const NOOP = () => {};

function SidebarMembers() {
  const members = [person('alice', 'owner', 'CEO'), person('bob', 'admin', 'CTO'), person('carol', 'member', 'Designer'), person('dave', 'member')];
  const people = sidebarPeople({ members, contacts: [], chats: [], groups: [], currentUsername: 'dave', selfCid: null }, membersToShow(useIsMobile()));
  return (
    <SidebarProvider>
      <TooltipProvider delayDuration={0}>
        <div style={{ width: 256, padding: 16 }}>
          <SidebarMenu>
            <MemberListItems
              rows={people.members}
              total={people.allMembers.length}
              activePeerCid={null}
              blocks={{ managePermissions: null, changeRole: null, remove: null }}
              nameOfLevel={(id) => id}
              openChatWith={OPEN_NOTHING}
              openFilesOf={OPEN_NOTHING}
              onEditMember={NOOP}
              onRemoveMember={NOOP}
              onManagePermissions={NOOP}
              onShowAllMembers={NOOP}
            />
          </SidebarMenu>
        </div>
      </TooltipProvider>
    </SidebarProvider>
  );
}

const ME = 1n;
const PEER = 2n;
const NOON = new Date().setHours(12, 0, 0, 0);

const message = (index, from, extra) => ({
  id: `m${index}`, content: `Message number ${index}`, sender_cid: from, recipient_cid: from === ME ? PEER : ME,
  timestamp: NOON + index * 60_000, index, status: 'delivered', message_type: 'text', ...extra,
});

/** A live-document bubble with a plain message under it, and a message that carries reactions. */
function P2PConversation() {
  const messages = [
    message(0, PEER),
    message(1, ME, { message_type: 'live_document', document_id: 'doc-1', document_title: 'Launch plan' }),
    message(2, PEER),
    message(3, ME, { reactions: [{ emoji: '👍', reactorCid: PEER, at: 1, active: true }, { emoji: '🎉', reactorCid: PEER, at: 2, active: true }] }),
    message(4, PEER),
    message(5, ME),
  ].map((m) => authored(m, { cid: ME, username: 'me', displayName: 'Me' }, { cid: PEER, name: 'Ada', username: 'ada' }));
  const nothing = () => {};
  return (
    <TooltipProvider>
      <div style={{ height: 640, display: 'flex', flexDirection: 'column' }}>
        <MessageList
          messages={messages} greeting="Say hello to Ada." emptyHeading="No messages yet" namesSenders={false} deliveryTicks selfCid={ME}
          reactorName={(cid) => (cid === ME ? 'You' : 'Ada')}
          isLoadingMore={false} isLoadingHistory={false} hasMorePages={false}
          onScroll={nothing} onRetryMessage={nothing} onOpenDocument={nothing}
          onAcceptTransfer={nothing} onDeclineTransfer={nothing} onCancelTransfer={nothing} onOpenFile={nothing}
          onEditMessage={nothing} onDeleteMessage={nothing} onReplyMessage={nothing}
          focusComposer={nothing} onReactMessage={nothing} awaitingAcceptFrom={null}
          frequentReactions={DEFAULT_FREQUENT} onReactionAdded={nothing} unreadFromId={null} typing={[]}
        />
      </div>
    </TooltipProvider>
  );
}

const PICTURE = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#d9822b"/><circle cx="32" cy="26" r="12" fill="#fff"/></svg>')}`;
const WORKSPACE_WITH_ADA = {
  members: { ada: { id: 'ada', username: 'ada', displayName: 'Ada Lovelace', role: 'member', isOnline: true, avatarUrl: PICTURE } },
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  nodes: {}, treeSchema: null, loading: { workspace: false, members: false, nodes: false },
};

/**
 * The whole conversation, unmodified; there is no agent behind it, so the link reads as down.
 * Inside a router, as in the app: the header's files button navigates to the file manager.
 */
function WholeChat() {
  return (
    <div style={{ height: '100vh' }}>
      <MemoryRouter initialEntries={['/workspace']}>
        <WorkspaceProvider state={WORKSPACE_WITH_ADA}>
          <ConfirmDialogProvider><TooltipProvider>
            <NoApps me="me"><P2PChat onBack={null} peerCid={PEER} peerName="Ada Lovelace" peerUsername="ada" currentUserCid={ME} currentUserName="Me" /></NoApps>
          </TooltipProvider></ConfirmDialogProvider>
        </WorkspaceProvider>
      </MemoryRouter>
    </div>
  );
}

/** The drop target where a document is open: the real target and the real reason, with a stand-in body. */
function DropUnavailable({ state }) {
  return (
    <div style={{ height: '100vh' }}>
      <ChatDropTarget className="h-full bg-background" testId="p2p-chat" recipient="Ada Lovelace" hint="They wait above the message box until you press Send." onFiles={() => {}} unavailable={dropUnavailableReason(state)}>
        <p style={{ padding: 16 }}>The conversation behind the overlay.</p>
      </ChatDropTarget>
    </div>
  );
}

export const SCENARIOS = { 'document-open': () => <DropUnavailable state={{ carriesFiles: true, viewingDocument: true, paused: false }} />, 'paused-drag': () => <DropUnavailable state={{ carriesFiles: true, viewingDocument: false, paused: true }} />, 'p2p-chat': WholeChat, 'call-share-chat': () => <CallContext.Provider value={sharingContext(PEER, 'ada')}><WholeChat /></CallContext.Provider>, 'sidebar-members': SidebarMembers, 'p2p-conversation': P2PConversation, ...PEOPLE_SCENARIOS, ...OVERLAY_SCENARIOS, ...SPACING_SCENARIOS, ...SCREEN_SCENARIOS, ...AVATAR_GROUP_SCENARIOS, ...NODE_BAR_SCENARIOS, ...NODE_BAR_APPS_SCENARIOS, ...SIDEBAR_SCENARIOS, ...PERMISSION_SCENARIOS, ...FILE_MANAGER_SCENARIOS, ...SHARE_SCENARIOS, ...RIBBON_SCENARIOS, ...APP_TOOLBAR_SCENARIOS, ...PEER_CONSENT_SCENARIOS, ...NODE_TAB_SCENARIOS, ...CALENDAR_SCENARIOS, ...CALENDAR_CHANGE_SCENARIOS, ...CALENDAR_TEAM_SCENARIOS, ...CALENDAR_HOME_SCENARIOS, ...CALENDAR_INSTALL_SCENARIOS, ...APP_STORE_SCENARIOS, ...CALENDAR_CHAT_SCENARIOS, ...NODE_CHAT_SCENARIOS, ...SEEN_BY_SCENARIOS, ...CHAT_UX_SCENARIOS, ...SEND_SCENARIOS, ...LINK_DOWN_SCENARIOS, ...CHAT_LINK_SCENARIOS, ...LINK_CARD_SCENARIOS, ...SCRATCHPAD_SCENARIOS, ...SERVER_FILE_SCENARIOS, ...CHAT_FILE_SCENARIOS, ...ACCOUNT_SWITCH_SCENARIOS, ...SIGN_IN_SCENARIOS, ...RECOVERY_SCENARIOS, ...PEER_IDENTITY_SCENARIOS, ...REMOVED_CONTACTS_SCENARIOS, ...VOLUNTEER_SCENARIOS, ...NEW_FEATURES_SCENARIOS, ...WHATS_NEW_ACCOUNT_SCENARIOS, ...CHAT_HEADER_SCENARIOS, ...CALL_HEADER_SCENARIOS, ...OUTAGE_SCENARIOS, ...RECOVERY_ROUTE_SCENARIOS, ...UPLOAD_TOAST_SCENARIOS, ...WAKE_LINK_SCENARIOS, ...NOTICE_SCENARIOS, ...PAGE_NOTICE_SCENARIOS, ...APP_SETTINGS_SCENARIOS, ...BILLING_SCENARIOS, ...FILE_OPENER_SCENARIOS, ...SAVED_FILE_SCENARIOS, ...RECENTLY_OPENED_SCENARIOS, ...AT_REST_SCENARIOS, ...APP_OVERFLOW_SCENARIOS, ...REFRESH_SCENARIOS, ...INSTALL_REFUSED_SCENARIOS, ...CLAIM_CODE_SCENARIOS, ...PHOTO_SCENARIOS, ...PUSH_SCENARIOS, ...WAKE_DISPLAY_SCENARIOS, ...AGENT_CHIP_SCENARIOS, ...REPORT_A_BUG_SCENARIOS, ...DEVICE_PAIRING_SCENARIOS, ...MOBILE_APP_SCENARIOS, ...MOBILE_CHROME_SCENARIOS, ...SIDEBAR_PEOPLE_SCENARIOS, ...DETACHED_SCENARIOS, ...LOOK_SCENARIOS, ...SPACE_DAY_SCENARIOS, ...SETTINGS_SCENARIOS, ...DESKS_SCENARIOS, ...START_BAR_SCENARIOS, ...WINDOW_PEOPLE_SCENARIOS, ...ABOUT_SCENARIOS, ...PUBLISHING_SCENARIOS, ...NETWORK_SETTINGS_SCENARIOS, ...NETWORK_MAP_SCENARIOS, ...FIRST_SCREEN_SCENARIOS, ...FIRST_SCREEN_NOTICE_SCENARIOS, ...REMOVE_ACCOUNT_SCENARIOS, ...CONNECTION_SCENARIOS, ...DESKTOP_SCENARIOS, ...DESKTOP_TAB_SCENARIOS, ...UPDATE_BANNER_SCENARIOS, ...NETWORK_PATH_SCENARIOS };
