/**
 * The first screen, drawn by its shipped view (FirstScreen) with the accounts typed in where the
 * page asks the agent: `?accounts=0` is a new device, any other number that many cards (the first
 * signed in, with unread; the rest saved and signed out; the last one's workspace was never
 * opened on this device, so it goes by its address). `settled=0` holds the accounts unknown (the
 * card's silhouette and its wait, on the real clock), `phone=1` is a phone's card, `form=1` is
 * "Use another account" pressed, `ask=idle|waiting|granted|denied` a computer whose Chrome has still to
 * ask about local-network access, at that step of "Allow access to Citadel Agent". The form in the card is the shipped Login. Input only; the real
 * page with no agent behind it is the `landing` scenario.
 */
import { MemoryRouter } from 'react-router-dom';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { FirstScreen } from '@/components/first-screen/FirstScreen';
import { Login } from '@/components/Login';
import { notificationService } from '@/lib/notification-service';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { ConnectionRetryModal } from '@/components/ConnectionRetryModal';
import { firstScreenVoice } from '@/lib/first-screen/card-voice';
import { agentSeen } from '@/lib/connection-states/agent-seen';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { ACCOUNTS_WAIT_CAP_MS, useAccountsSettled } from '@/components/first-screen/first-screen-settle';
import { signedOutCards } from '@/lib/first-screen/saved-accounts';
import { loopbackAsk } from '@/lib/loopback-ask/loopback-ask';

/** `ask=`: the step of "Allow access", typed in where the page reads Chrome's permission. */
const ASKED = { idle: { phase: 'idle', access: 'prompt' }, waiting: { phase: 'waiting', access: 'prompt' }, granted: { phase: 'granted', access: 'granted' }, denied: { phase: 'denied', access: 'denied' } };
const asked = ASKED[new URLSearchParams(location.search).get('ask') ?? ''];
if (asked) {
  agentMode.set('worker');
  loopbackAsk.set({ ...asked, folded: false });
}

const NOTHING = () => {};
const LIVE = { cid: 42n, username: 'mara', server_address: 'wss://tidewater.work.avarok.net/', server_host: 'tidewater.work.avarok.net', peer_connections: {}, workspaceName: 'mara', storedSessionIndex: 0 };
/** @type {import('@/lib/first-screen/saved-accounts').SavedAccountCard[]} */
const SAVED = [
  { username: 'mara.lindqvist', server: 'harbor-studio.work.avarok.net', person: 'mara.lindqvist', workspace: 'Harbor Studio', state: 'out' },
  { username: 'm.lindqvist-contractor-account', server: 'a-very-long-workspace-address.research-and-development.example.org:12349', person: 'Mara Lindqvist of the Platform Reliability Group', workspace: null, state: 'out' },
];

/** @returns {import('@/components/first-screen/use-first-screen-accounts').FirstScreenAccounts} */
export function accounts(count, settled = true) {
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
    saved, personOf: () => 'Mara Lindqvist', workspaceOf: () => 'Tidewater Labs', unreadable: false, count: sessions.length + saved.length, settled,
  };
}

const q = (name, fallback) => new URLSearchParams(location.search).get(name) ?? fallback;
const at = (name, fallback = 'never') => { const v = q(name, fallback); return v === 'never' ? Number.POSITIVE_INFINITY : Number(v); };

const computer = () => q('phone', '0') !== '1';
const formOpen = () => q('form', '0') === '1';
/** The shipped form, as the page draws it in the card: Back where it took the account cards' place. */
const signInForm = (returning) => <Login onNext={NOTHING} onCancel={returning && formOpen() ? NOTHING : undefined} initialUsername={undefined} />;

/** Every press the screen hands to the page, in order, for a check to read: `window.firstScreenPresses`. */
const presses = /** @type {{ firstScreenPresses?: string[] }} */ (/** @type {unknown} */ (window));
const pressed = (what) => () => { (presses.firstScreenPresses ??= []).push(what); };

/**
 * The accounts arriving late, through the shipped wait (useAccountsSettled, its real cap):
 * `reached` is when the page reaches an agent (at once by default; `never` for one it never reaches),
 * `known` when the agent answers (`never` for an agent that does not), `arrive` when the
 * device's accounts first show in that answer (a second tab can be answered "none" at first).
 */
function Arrival() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const tick = setInterval(() => setNow(performance.now() - start), 20);
    return () => clearInterval(tick);
  }, []);
  const settled = useAccountsSettled(now >= at('known'), now >= at('reached', '0'), ACCOUNTS_WAIT_CAP_MS);
  const shown = accounts(now >= at('arrive') ? Number(q('accounts', '3')) : 0, settled);
  shown.live.handleNavigate = async () => pressed('open live session')();
  return <FirstScreen accounts={shown} computer={computer()} signIn={signInForm(shown.count > 0)} formOpen={false} onSignIn={pressed('sign in')} onSignInAs={(username) => pressed(`open ${username}`)()} onCreateAccount={pressed('create an account')} />;
}
/**
 * Two accounts signed out on one workspace host, through the shipped merge (signedOutCards): johndoe is on
 * the page's saved list, nologik only in the agent's own accounts (signed out from the page, which drops it
 * from that list). The owner's device on 2026-12-13, where the page drew one card and the menu bar two.
 */
function oneHost() {
  const host = 'stealth.work.avarok.net';
  const saved = signedOutCards([{ username: 'johndoe', serverAddress: host, fullName: 'John Doe' }],
    [{ cid: 1n, username: 'johndoe', server: host, fullName: 'John Doe' }, { cid: 2n, username: 'nologik', server: host, fullName: '' }], [], true);
  const base = accounts(0);
  return { ...base, saved, personOf: () => '', workspaceOf: () => null, count: saved.length };
}
/**
 * No agent at all (state e): the card waits on the real clock, and when it asks for the connection
 * dialog the shipped one opens over it, as WorkspaceApp opens it (the in-page agent's state on a
 * phone, `phone=1`). Closed, the card keeps its line and Try again.
 */
function NoAgent() {
  const [closed, setClosed] = useState(false);
  const down = useSyncExternalStore(firstScreenVoice.subscribe, firstScreenVoice.get) === 'down';
  useEffect(() => { agentMode.set(computer() ? 'loopback' : 'worker'); agentSeen.set(computer() ? 'seen' : 'never'); }, []);
  const nav = computer() ? navigator : /** @type {Navigator} */ (/** @type {unknown} */ ({ platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 }));
  return (
    <>
      <FirstScreen accounts={accounts(0, false)} computer={computer()} signIn={signInForm(false)} formOpen={false} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
      <ConnectionRetryModal isOpen={down && !closed} onClose={() => setClosed(true)} onRetry={() => Promise.reject(new Error('WebSocket to the agent closed before opening (1006)'))} maxRetries={1} navigatorRef={nav} />
    </>
  );
}

export const FIRST_SCREEN_SCENARIOS = {
  'first-screen-one-host': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={oneHost()} computer={computer()} signIn={signInForm(true)} formOpen={false} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'first-screen': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={accounts(Number(q('accounts', '2')), q('settled', '1') === '1')} computer={computer()} signIn={signInForm(Number(q('accounts', '2')) > 0)} formOpen={formOpen()}
        onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'first-screen-no-agent': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider><NoAgent /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'first-screen-arrival': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider><Arrival /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
};
