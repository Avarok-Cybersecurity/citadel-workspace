/**
 * The first screen, drawn by its shipped view (FirstScreen) with the accounts typed in where the
 * page asks the agent: `?accounts=0` is a new device, any other number that many cards (the first
 * signed in, with unread; the rest saved and signed out; the last one's workspace was never
 * opened on this device, so it goes by its address). Input only; the real page with no agent
 * behind it is the `landing` scenario.
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
import { notificationService } from '@/lib/notification-service';
import { LoopbackPermissionNotice } from '@/components/agent-setup/LoopbackPermissionNotice';
import { createLoopbackDialLedger } from '@/lib/loopback-permission';
import { createValueStore } from '@/lib/value-store';
import { bottomNoticeInset } from '@/lib/bottom-notice-inset';

const NOTHING = () => {};
const LIVE = { cid: 42n, username: 'mara', server_address: 'wss://tidewater.work.avarok.net/', server_host: 'tidewater.work.avarok.net', peer_connections: {}, workspaceName: 'mara', storedSessionIndex: 0 };
/** @type {import('@/lib/first-screen/saved-accounts').SavedAccountCard[]} */
const SAVED = [
  { username: 'mara.lindqvist', server: 'harbor-studio.work.avarok.net', person: 'mara.lindqvist', workspace: 'Harbor Studio', state: 'out' },
  { username: 'm.lindqvist-contractor-account', server: 'a-very-long-workspace-address.research-and-development.example.org:12349', person: 'Mara Lindqvist of the Platform Reliability Group', workspace: null, state: 'out' },
];

/** @returns {import('@/components/first-screen/use-first-screen-accounts').FirstScreenAccounts} */
function accounts(count) {
  const sessions = count > 0 ? [LIVE] : [];
  // Past the three drawn above, more saved accounts like the first: a device with many (a shared test machine has dozens).
  const more = Array.from({ length: Math.max(0, count - 1 - SAVED.length) }, (_, i) => ({ ...SAVED[0], username: `mara.${i + 2}`, workspace: `Harbor Studio ${i + 2}` }));
  const saved = [...SAVED, ...more].slice(0, Math.max(0, count - 1));
  return {
    live: {
      sessions, answered: true, disconnectTarget: null, setDisconnectTarget: NOTHING, glowingSessionCid: null, notificationCounts: new Map([['42', 3]]),
      loadingModal: { open: false, status: 'disconnecting', workspaceName: '' }, loadActiveSessions: async () => {}, handleNavigate: async () => {}, handleDisconnect: NOTHING,
      handleConfirmDisconnect: async () => {}, handleLoadingComplete: NOTHING, notificationService, signInRequest: null, clearTakeover: NOTHING,
    },
    // The signed-in account's workspace is remembered by name, as is the first saved one's; the last was never opened here.
    saved, personOf: () => 'Mara Lindqvist', workspaceOf: () => 'Tidewater Labs', unreadable: false, count: sessions.length + saved.length,
  };
}

/** Chrome reading `prompt` for the local-network permission: the input that shows the explainer. */
const PROMPTING = { query: async () => Object.assign(new EventTarget(), { state: 'prompt' }) };

const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
export const FIRST_SCREEN_SCENARIOS = {
  'first-screen': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={accounts(Number(q('accounts', '2')))} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  // The first screen with Chrome's local-network explainer over it, through the same inset the app shares.
  'first-screen-explainer': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={accounts(Number(q('accounts', '0')))} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
      <LoopbackPermissionNotice permissions={PROMPTING} isComputer mode={createValueStore('mode', 'worker')} dials={createLoopbackDialLedger()} ask={async () => 'silent'} reload={NOTHING} recovery={createValueStore('recovery', 'none')} inset={bottomNoticeInset} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
};
