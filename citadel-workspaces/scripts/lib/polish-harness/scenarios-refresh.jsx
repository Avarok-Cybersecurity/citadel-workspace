/**
 * The real WorkspaceLoader over an open dialog and a running app (the Calendar in its tab, as
 * scenarios-app-overflow.jsx mounts it), with a same-session refresh on demand: window.__refresh()
 * raises the nodes' loading flag, as postAuthSetup's listNodes does on a claim, an attach or a
 * reconnect, and lowers it a moment later. checks-refresh.mjs asserts both survive it. The agent
 * is stood in at its two seams: the connection already held, and requests that go unanswered.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { WorkspaceLoader } from '@/components/ui/workspace-loader';
import WorkspaceService from '@/lib/workspace-service';
import { ConnectionManager } from '@/lib/connection';
import { websocketService } from '@/lib/websocket-service';
import { CALENDAR_STATE, CalendarInItsTab } from './scenarios-app-overflow.jsx';

const SESSION = 7n;

/**
 * The tab is already connected (the loader's start-up claim takes its "already connected" branch,
 * as after a reload), and the agent answers nothing: the scenario's state is the workspace's.
 * Stood in when this scenario mounts, never on import: every scenario shares one bundle, and at
 * module level these replaced the session and the agent for all of them (the sidebar and members
 * scenarios then rendered without their rows).
 */
function standIn() {
  ConnectionManager.getInstance().getConnectionInfo = () => ({ cid: SESSION, username: 'me' });
  websocketService.sendMessage = async () => undefined;
  // postAuthSetup's first step, before any read and so before the workspace is on screen.
  WorkspaceService.setConnectionId(SESSION);
  return true;
}

function Refreshing() {
  // A state initialiser runs during the first render, before the loader below mounts and reads them.
  useState(standIn);
  const [reading, setReading] = useState(false);
  useEffect(() => {
    /** @type {Window & { __refresh?: () => Promise<void> }} */ (window).__refresh = () => new Promise((done) => {
      setReading(true);
      setTimeout(() => { setReading(false); done(undefined); }, 300);
    });
  }, []);
  const state = { ...CALENDAR_STATE, loading: { ...CALENDAR_STATE.loading, nodes: reading } };
  return (
    <MemoryRouter>
      <WorkspaceProvider state={state}>
        <PermissionsProvider>
          <TooltipProvider>
            <ConfirmDialogProvider>
              <WorkspaceLoader>
                <CalendarInItsTab />
                <Dialog open modal={false}>
                  <DialogContent aria-describedby={undefined} data-testid="refresh-dialog">
                    <DialogTitle>Edit the event</DialogTitle>
                    <input aria-label="Event title" data-testid="refresh-dialog-input" defaultValue="" />
                  </DialogContent>
                </Dialog>
              </WorkspaceLoader>
            </ConfirmDialogProvider>
          </TooltipProvider>
        </PermissionsProvider>
      </WorkspaceProvider>
    </MemoryRouter>
  );
}

export const REFRESH_SCENARIOS = { 'refresh-keeps-workspace': () => <Refreshing /> };
