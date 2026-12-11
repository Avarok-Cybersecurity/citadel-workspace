/**
 * The look's own surfaces, for the captures and the geometry walker: the theme manager as Settings
 * mounts it, with the provider that tells it light from dark, and a ringing call over a chat.
 * Real components, typed-in input; nothing replaced.
 */
import { ThemeProvider } from 'next-themes';
import { LookSync } from '@/components/theme/LookSync';
import { LookManager } from '@/components/theme/manager/LookManager';
import { WorkspaceLookControls } from '@/components/theme/manager/WorkspaceLookControls';
import { IncomingCallCard } from '@/components/call/IncomingCallCard';
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { AppLayout } from '@/components/layout/AppLayout';
import { OfficeLayout } from '@/components/office/OfficeLayout';
import { NodeChatPane } from './scenarios-node-chat.jsx';
import { workspaceState } from './workspace-state';

const NOTHING = () => {};
const mode = () => (new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light');

function Manager({ canEdit }) {
  return (
    <ThemeProvider attribute="class" forcedTheme={mode()} storageKey="polish:theme">
      <LookSync />
      <main className="mx-auto max-w-[720px] space-y-5 bg-background p-[16px]" data-testid="look-scenario">
        <LookManager />
        <WorkspaceLookControls canEdit={canEdit} workspaceId="w" />
      </main>
    </ThemeProvider>
  );
}

function RingingCall() {
  return (
    <div style={{ height: '100vh' }} className="bg-background">
      <NodeChatPane />
      <IncomingCallCard callerName="Ada Lovelace" callerUsername="ada" media={{ audio: true, video: true }} roomName="Engine room" onAccept={NOTHING} onDecline={NOTHING} />
    </div>
  );
}

const STATE = workspaceState({
  members: { me: { id: 'me', username: 'me', displayName: 'Me', isOnline: true, banned: false, createdAt: 0, updatedAt: 0 } },
  currentUser: { id: 'me', username: 'me', name: 'Me' },
  workspace: { id: 'w', name: 'Stealth Inference Research', metadata: new Uint8Array() },
});
const ROSTER = { members: [], isLoadingMembers: false, membersUnavailable: false, membersHidden: false };

/** A space's page as the app draws it: the shell, the page layout with its header bar, and the chat filling the rest. */
function SpacePage() {
  return (
    <MemoryRouter initialEntries={['/workspace']}>
      <WorkspaceProvider state={STATE}>
        <PermissionsProvider>
          <ConfirmDialogProvider>
            <TooltipProvider>
              <AppLayout>
                <OfficeLayout title="Engine room" nodeId={null} roster={ROSTER} isEditing={false} onEditToggle={NOTHING} canEdit>
                  <div className="h-full min-h-0"><NodeChatPane /></div>
                </OfficeLayout>
              </AppLayout>
            </TooltipProvider>
          </ConfirmDialogProvider>
        </PermissionsProvider>
      </WorkspaceProvider>
    </MemoryRouter>
  );
}

export const LOOK_SCENARIOS = {
  'app-space-page': () => <SpacePage />,
  'look-manager': () => <Manager canEdit />,
  'look-manager-member': () => <Manager canEdit={false} />,
  'call-incoming': () => <RingingCall />,
};
