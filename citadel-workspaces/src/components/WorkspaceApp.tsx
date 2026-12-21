import React from 'react';
import { WorkspaceEventHandler } from './WorkspaceEventHandler';
import { ErrorDisplay } from './ui/error-display';
import { ProtocolWarning } from './ui/protocol-warning';
import { ConnectionRetryModal } from './ConnectionRetryModal';
import { LazyRemovedContactsDialog } from './contacts/lazy-removed-contacts';
import { permissionDialogOpen, retryDialogOpen } from './connection-retry-types';
import { installedAgentRecovery, type RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { websocketService } from '@/lib/websocket-service';
import { ConnectionService } from '@/lib/connection-service';
import { startGroupResponseService } from '@/lib/group-conversations/group-response-service';
import { useConnectionHandler } from './hooks';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { useUnreadBrowserStore } from '@/hooks/use-unread-browser-store';
import { debugLog } from '@/lib/debug-config';
import { useAgentRequired } from '@/lib/onboarding/agent-optional';
import { useAgentRestarting } from '@/hooks/use-agent-restarting';
import { useLoopbackState, type LoopbackState } from './connection/use-loopback-state';
import { LazyConnectionProblem } from './connection/lazy-connection-problem';
import { permissionDialogRequested } from '@/lib/connection-states/pill-requests';
import { firstScreenVoice } from '@/lib/first-screen/card-voice';

const reloadPage = (): void => window.location.reload();
const ignoreGrant = (): void => undefined;

/**
 * WorkspaceApp is the main container component that provides:
 * 1. Event handling and state management through WorkspaceEventHandler
 * 2. Error and warning notifications
 * 3. Global UI elements
 * 4. Centralized notification system
 */
export const WorkspaceApp: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    showConnectionRetry,
    connectionError,
    orphanSessionCid,
    setShowConnectionRetry,
  } = useConnectionHandler();

  const { isOnline } = useOnlineStatus();
  // This dialog would offer a download of the agent that just answered, and cover the notice that
  // says what is wrong and offers the ways out. The page goes on trying without it.
  const browserStoreUnread: boolean = useUnreadBrowserStore();
  // False on the create-workspace flow, which talks only to the control plane
  // and is where a visitor without the agent is expected to be. See
  // lib/onboarding/agent-optional.ts.
  const agentRequired: boolean = useAgentRequired();
  // Nor in the first moments of a loss, which the banner says quietly (lib/reconnect/agent-restart.ts).
  const restarting: boolean = useAgentRestarting();
  // Nor while the first screen's card waits for a first agent: it says so itself, up to the same grace.
  const firstScreenWaiting: boolean = React.useSyncExternalStore(firstScreenVoice.subscribe, firstScreenVoice.get) === 'waiting';
  // Nor while the pill says to choose Allow, for a known agent the page could not reach.
  const recovery: RecoveryState = React.useSyncExternalStore(installedAgentRecovery.subscribe, installedAgentRecovery.get);
  // The pill acts on a grant (AgentConnectionPill.tsx); this reading only decides the dialogs.
  const { access: loopback }: LoopbackState = useLoopbackState(navigator, location.host, ignoreGrant);
  const retryOpen: boolean = retryDialogOpen({ failed: showConnectionRetry, online: isOnline, agentRequired, restarting, firstScreenWaiting, browserStoreUnread, installedAgentRecovery: recovery, loopback });
  const requested: boolean = React.useSyncExternalStore(permissionDialogRequested.subscribe, permissionDialogRequested.get);
  const deniedOpen: boolean = permissionDialogOpen({ retryDialogOpen: retryOpen, online: isOnline, agentRequired, loopback, requested });

  // The translator from group responses to group:* events, started when the
  // workspace mounts. It used to be called ONLY inside the retry modal's
  // onRetry below — so in every session that never hit connection retry, no
  // group response was ever translated: creates, invites and member changes
  // all fell on the floor and the sidebar's group list stayed empty. The
  // retry-path call stays (the service is idempotent) so a listener is still
  // in place before a re-init.
  React.useEffect(() => {
    startGroupResponseService();
  }, []);

  return (
    <PermissionsProvider>
      <WorkspaceEventHandler>
        {children}

        <ErrorDisplay />
        <ProtocolWarning />
        <React.Suspense fallback={null}>
          <LazyRemovedContactsDialog />
        </React.Suspense>

        {/* Not while the browser reports no network. OfflineBanner is already
            saying so across the top, and this dialog would sit on top of it
            telling the user to "check your internet connection" while counting
            down retries that cannot succeed — two notices for one condition,
            and the blocking one adds nothing. The retry state itself is
            untouched, so when connectivity returns the dialog reappears if the
            connection genuinely has not come back. */}
        <ConnectionRetryModal
          isOpen={retryOpen}
          onClose={() => setShowConnectionRetry(false)}
          navigatorRef={navigator}
          errorMessage={connectionError || undefined}
          onRetry={async () => {
            if (orphanSessionCid) {
              try {
                await websocketService.setOrphanMode(true);
                const result: { cid?: bigint; } = await websocketService.claimSession(orphanSessionCid, true) as { cid?: bigint };
                if (result?.cid) {
                  ConnectionService.getInstance().updateConnectionStatus({
                    cid: result.cid,
                    isConnected: true
                  });
                  setShowConnectionRetry(false);
                  return;
                }
              } catch (error) {
                debugLog('WorkspaceApp', 'Failed to claim orphan session during retry:', error);
                throw error;
              }
            }
            // Group responses carry no request_id we track, so the listener has to
            // be in place before init or a GroupCreateSuccess arriving early is lost.
            startGroupResponseService();
            await websocketService.init();
          }}
        />
        {/* Asked for from the "blocked" pill: Chrome refused local-network access while the
            in-page agent works. No retries run behind it; its one action, and "try again", is a reload. */}
        {deniedOpen && (
          <React.Suspense fallback={null}>
            <LazyConnectionProblem onClose={() => permissionDialogRequested.set(false)} navigatorRef={navigator} failure={null} busy={false} retry={reloadPage} />
          </React.Suspense>
        )}
      </WorkspaceEventHandler>
    </PermissionsProvider>
  );
};

export default WorkspaceApp;
