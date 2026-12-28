/**
 * Conversations inside the real app shell (AppLayout: the fixed shell, the top bar, the sidebar),
 * for the phone gates (checks-mobile-fit). A chat measured on a bare page cannot show the shell
 * following the keyboard, the top bar's share of the screen, or anything the shell pushes sideways.
 * Inputs are typed in; no component is replaced.
 */
import { useEffect, useMemo } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { startKeyboardInsetTracking } from '@/lib/pwa/keyboard-inset';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { P2PChat } from '@/components/p2p/P2PChat';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { FileTransferModal } from '@/components/p2p/FileTransferModal';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { directTransport } from './scenarios-optimistic-send.jsx';
import { NodeChatPane } from './scenarios-node-chat.jsx';
import { ADA } from './scenarios-people.jsx';
import { NoApps } from './no-apps.jsx';
import { ContactsRead } from './contacts-read.jsx';
import { workspaceState } from './workspace-state';

const STATE = workspaceState({
  members: {
    ada: { id: ADA.id, username: ADA.username, displayName: ADA.displayName, isOnline: true, avatarUrl: ADA.avatarUrl, banned: false, createdAt: 0, updatedAt: 0 },
    me: { id: 'me', username: 'me', displayName: 'Me', isOnline: true, banned: false, createdAt: 0, updatedAt: 0 },
  },
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  workspace: { id: 'w', name: 'Stealth Inference Research', metadata: new Uint8Array(), acceptedDomains: [] },
});

const NO_ROSTER = { members: [], isLoadingMembers: false, membersUnavailable: false, membersHidden: false, reloadMembers: () => {} };

export function InApp({ children }) {
  // As main.tsx starts it for the app: the shell follows the visual viewport.
  useEffect(() => startKeyboardInsetTracking(), []);
  return (
    <MemoryRouter initialEntries={['/workspace']}>
      <WorkspaceProvider state={STATE}>
        <PermissionsProvider>
          <ConfirmDialogProvider>
            <TooltipProvider>
              <AppLayout><div className="h-full bg-background">{children}</div></AppLayout>
            </TooltipProvider>
          </ConfirmDialogProvider>
        </PermissionsProvider>
      </WorkspaceProvider>
    </MemoryRouter>
  );
}

export const DmWithAda = () => <NoApps me="me"><P2PChat onBack={() => {}} peerCid={2n} peerName="Ada Lovelace" peerUsername="ada" currentUserCid={1n} currentUserName="Me" /></NoApps>;

/** A direct chat with a history longer than the screen, all of it read. */
const DM_HISTORY = Array.from({ length: 14 }, (_, i) => ({
  id: `dm-${i}`, content: `${i + 1}. ${'The engine weaves algebraic patterns as the loom weaves flowers and leaves. '.repeat(1 + (i % 3))}`,
  sender_cid: i % 2 === 0 ? 2n : 1n, recipient_cid: i % 2 === 0 ? 1n : 2n, timestamp: new Date().setHours(9, i, 0, 0), index: i,
  status: /** @type {const} */ ('read'), message_type: /** @type {const} */ ('text'),
}));
function DmWithHistory() {
  const transport = useMemo(() => directTransport(false, DM_HISTORY), []);
  return <ChatPane apps={null} transport={transport} pause={null} header={() => null} titleBarNote={() => null} />;
}

const ADA_LISTED = { 2: { username: 'ada' } };
const ANSWER_WHEN_LET = () => new Promise((resolve) => { window.__contactsAnswer = () => resolve(undefined); });

export const MOBILE_APP_SCENARIOS = {
  'app-dm-history': () => <InApp><DmWithHistory /></InApp>,
  // Ada is no contact, and the list that says so has been read.
  'app-dm': () => <ContactsRead><InApp><DmWithAda /></InApp></ContactsRead>,
  // The same chat, opened before the agent answers with the contacts: `window.__contactsAnswer()` lets it.
  'app-dm-before-contacts': () => <ContactsRead whenAsked={ANSWER_WHEN_LET}><InApp><DmWithAda /></InApp></ContactsRead>,
  'app-dm-contact-before-contacts': () => <ContactsRead contacts={ADA_LISTED} whenAsked={ANSWER_WHEN_LET}><InApp><DmWithAda /></InApp></ContactsRead>,
  // The attach flow's dialog over the chat it was opened from (a file is chosen by the check).
  'app-send-file': () => <InApp><DmWithAda /><FileTransferModal isOpen onClose={() => {}} onSendFile={async () => {}} peerCid="2" /></InApp>,
  'app-channel': () => <InApp><NodeChatPane /></InApp>,
  // A space's chat as the app frames it: the page's bar with the space's name over the pane (the row that stays, slim, while typing).
  'app-space-chat': () => (
    <InApp>
      <OfficeLayout title="Engine room" nodeId={null} roster={NO_ROSTER} isEditing={false} onEditToggle={() => {}} canEdit>
        <div className="h-full min-h-0"><NodeChatPane /></div>
      </OfficeLayout>
    </InApp>
  ),
};
