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
import { useEffect, useState } from 'react';
import { ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS, useAccountsSettled } from '@/components/first-screen/first-screen-settle';
import { signedOutCards } from '@/lib/first-screen/saved-accounts';

const NOTHING = () => {};
const LIVE = { cid: 42n, username: 'mara', server_address: 'wss://tidewater.work.avarok.net/', server_host: 'tidewater.work.avarok.net', peer_connections: {}, workspaceName: 'mara', storedSessionIndex: 0 };
/** @type {import('@/lib/first-screen/saved-accounts').SavedAccountCard[]} */
const SAVED = [
  { username: 'mara.lindqvist', server: 'harbor-studio.work.avarok.net', person: 'mara.lindqvist', workspace: 'Harbor Studio', state: 'out' },
  { username: 'm.lindqvist-contractor-account', server: 'a-very-long-workspace-address.research-and-development.example.org:12349', person: 'Mara Lindqvist of the Platform Reliability Group', workspace: null, state: 'out' },
];

/** @returns {import('@/components/first-screen/use-first-screen-accounts').FirstScreenAccounts} */
function accounts(count, settled = true) {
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

/** Every press the screen hands to the page, in order, for a check to read: `window.firstScreenPresses`. */
const presses = /** @type {{ firstScreenPresses?: string[] }} */ (/** @type {unknown} */ (window));
const pressed = (what) => () => { (presses.firstScreenPresses ??= []).push(what); };

/**
 * The accounts arriving late, through the shipped wait (useAccountsSettled, its real cap and ceiling):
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
  const settled = useAccountsSettled(now >= at('known'), now >= at('reached', '0'), ACCOUNTS_WAIT_CAP_MS, AGENT_WAIT_CEILING_MS);
  const shown = accounts(now >= at('arrive') ? Number(q('accounts', '3')) : 0, settled);
  shown.live.handleNavigate = async () => pressed('open live session')();
  return <FirstScreen accounts={shown} onSignIn={pressed('sign in')} onSignInAs={(username) => pressed(`open ${username}`)()} onCreateAccount={pressed('create an account')} />;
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
export const FIRST_SCREEN_SCENARIOS = {
  'first-screen-one-host': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={oneHost()} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'first-screen': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider>
      <FirstScreen accounts={accounts(Number(q('accounts', '2')))} onSignIn={NOTHING} onSignInAs={NOTHING} onCreateAccount={NOTHING} />
    </TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
  'first-screen-arrival': () => (
    <MemoryRouter><ConfirmDialogProvider><TooltipProvider><Arrival /></TooltipProvider></ConfirmDialogProvider></MemoryRouter>
  ),
};
