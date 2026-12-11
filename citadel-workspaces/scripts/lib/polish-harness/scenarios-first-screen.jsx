/**
 * The first screen, drawn by its shipped view (FirstScreen) with the accounts typed in where the
 * page asks the agent: `?accounts=0` is a new device, any other number that many cards (the first
 * signed in, with unread; the rest saved and signed out). Input only; the real page with no agent
 * behind it is the `landing` scenario.
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { FirstScreen } from '@/components/first-screen/FirstScreen';

const NOTHING = () => {};
const LIVE = { cid: 42n, username: 'mara', server_address: 'wss://tidewater.work.avarok.net/', server_host: 'tidewater.work.avarok.net', peer_connections: {}, workspaceName: 'mara', storedSessionIndex: 0 };
const SAVED = [
  { username: 'mara.lindqvist', server: 'harbor-studio.work.avarok.net', person: 'mara.lindqvist', state: 'out' },
  { username: 'm.lindqvist-contractor-account', server: 'a-very-long-workspace-address.research-and-development.example.org:12349', person: 'Mara Lindqvist of the Platform Reliability Group', state: 'out' },
];

function accounts(count) {
  const sessions = count > 0 ? [LIVE] : [];
  const saved = SAVED.slice(0, Math.max(0, count - 1));
  return {
    live: {
      sessions, answered: true, disconnectTarget: null, setDisconnectTarget: NOTHING, glowingSessionCid: null, notificationCounts: new Map([['42', 3]]),
      loadingModal: { open: false, status: 'disconnecting', workspaceName: '' }, loadActiveSessions: async () => {}, handleNavigate: async () => {}, handleDisconnect: NOTHING,
      handleConfirmDisconnect: async () => {}, handleLoadingComplete: NOTHING, signInRequest: null, clearTakeover: NOTHING,
    },
    saved, personOf: () => 'Mara Lindqvist', count: sessions.length + saved.length,
  };
}

const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
export const FIRST_SCREEN_SCENARIOS = {
  'first-screen': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={accounts(Number(q('accounts', '2')))} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
};
