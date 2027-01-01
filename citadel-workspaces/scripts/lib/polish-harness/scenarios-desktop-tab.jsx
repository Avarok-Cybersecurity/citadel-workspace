/**
 * A space's pane with "+" and the Desktop tab it opens: the real tab model (useNodeTabs, with no
 * memory, so each visit starts with the tab closed), the real row, and the desktop of
 * scenarios-desktop.jsx as the tab's panel. The reader holds no permission here: a member who
 * may change nothing.
 *
 * `window.harnessRing()` rings a call and `window.harnessAsk()` asks a question, as the app does
 * from outside any pane (a call card and a dialog at the page's top level); the App Store button
 * raises a toast, and `window.harnessAskForPage()` asks for the page tab as a link from elsewhere does. They are how a check sees that what is drawn beside a pane stays in sight and
 * in reach while the pane is full screen.
 */
import { useEffect, useState } from 'react';
import { NodeTabs } from '@/components/office/tabs/NodeTabs';
import { useNodeTabs } from '@/components/office/tabs/use-node-tabs';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { askForTab } from '@/lib/node-tabs/tab-memory';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
import { PermissionsProvider } from '@/contexts/PermissionsContext';
import { IncomingCallCard } from '@/components/call/IncomingCallCard';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Toaster } from '@/components/ui/sonner';
import { toast } from '@/hooks/use-toast';
import { DESK_LAUNCHER, Stage } from './scenarios-desktop.jsx';
import { pageScreen } from '@/lib/fullscreen/page-screen';
import { workspaceState } from './workspace-state';

const STATE = workspaceState({ currentUser: { id: 'me', username: 'me', name: 'Me' } });
const WRITER = { writeNodeTabs: async () => undefined, setDefaultAppTabs: async () => undefined };
const MEDIA = { audio: true, video: false, screen: false };

function Space() {
  const model = useNodeTabs({ nodeId: 'n1', chatEnabled: false, nodeMetadata: { app_tabs: ['com.acme.kanban'] }, workspaceMetadata: {}, here: INSTALLS_UNKNOWN, writer: WRITER, memory: null });
  const [ringing, setRinging] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answers, setAnswers] = useState(/** @type {string[]} */ ([]));
  useEffect(() => { Object.assign(window, { harnessRing: () => setRinging(true), harnessAsk: () => setAsking(true), harnessAskForPage: () => askForTab('n1', 'content') }); }, []);
  const note = (/** @type {string} */ what) => setAnswers((all) => [...all, what]);
  return (
    <>
      <Toaster />
      {ringing && <IncomingCallCard callerName="Ada Lovelace" callerUsername="ada" media={MEDIA} roomName={null} onAccept={() => { note('accepted'); setRinging(false); }} onDecline={() => { note('declined'); setRinging(false); }} />}
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent data-testid="harness-question">
          <AlertDialogHeader><AlertDialogTitle>Let Kanban read your calendar?</AlertDialogTitle><AlertDialogDescription>It asks once.</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel onClick={() => note('refused')}>Not now</AlertDialogCancel><AlertDialogAction onClick={() => note('allowed')}>Allow</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <output hidden data-testid="harness-answers">{answers.join(',')}</output>
      <header className="flex h-[56px] items-center border-b border-border bg-card px-[16px] text-sm font-semibold" data-testid="harness-chrome">Platform</header>
      <div style={{ height: 'calc(100dvh - 56px)' }} className="flex w-full min-w-0 flex-col" data-testid="node-tabs-pane">
        <NodeTabs screen={pageScreen} model={model} contentView={<div data-testid="node-tabs-page" className="p-[16px]">The page</div>} chatChannelId={null} nodeId="n1" roomName="Platform"
          currentUserId="1" currentUserName="me" currentUserCid={1n} rules={null}
          appPanel={(appId) => <div data-testid="harness-app-pane" className="flex-1 bg-muted p-[16px]">{appId}<input aria-label="A field in the app" className="ml-[8px] h-[44px] border border-border px-[8px]" /></div>}
          desktopPanel={<Stage open={[DESK_LAUNCHER]} height="100%" onStore={() => { toast({ title: 'The App Store is open' }); }} />} />
      </div>
    </>
  );
}

export const DESKTOP_TAB_SCENARIOS = {
  'desk-tab': () => <WorkspaceProvider state={STATE}><PermissionsProvider><Space /></PermissionsProvider></WorkspaceProvider>,
};
