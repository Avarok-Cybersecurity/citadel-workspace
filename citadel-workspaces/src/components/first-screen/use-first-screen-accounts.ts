/**
 * The accounts the first screen offers: the sessions the agent holds, and the accounts it holds none
 * for (the page's saved list and the agent's own accounts), for the page to decide between "Welcome back" and a new device's greeting, and
 * for the list to draw. Gathered on mount and again each time the page's connection to an agent
 * comes up: while the installed agent restarts the page runs on the in-page agent, which holds no
 * account, and a list read then would forget the account until a later reload.
 */
import { useEffect, useMemo, useState } from 'react';
import { useEventListener } from '@/hooks/use-event-listener';
import { debugLog } from '@/lib/debug-config';
import { useSavedAccounts, type SavedAccounts } from '@/components/account-saved-list';
import { useOrphanSessions } from '@/components/useOrphanSessions';
import type { UseOrphanSessionsResult } from '@/components/useOrphanSessions-types';
import { rememberedWorkspace, signedOutCards, type SavedAccountCard } from '@/lib/first-screen/saved-accounts';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { sameAddress, sessionIsOnServer } from '@/lib/sessions/same-server';
import { ACCOUNTS_WAIT_CAP_MS, useAccountsSettled } from './first-screen-settle';
import { FIRST_SCREEN_AGENT } from './first-screen-agent';
import { ACCOUNT_REMOVED } from '@/lib/accounts/account-events';
import type { StoredSession } from '@/types/session-types';

export interface FirstScreenAccounts {
  /** The live sessions, with everything their cards do (open, sign out) and the dialogs those open. */
  live: UseOrphanSessionsResult;
  /** Saved accounts, and the agent's own, with no live session. */
  saved: SavedAccountCard[];
  /** A live session's person, as last saved; the username when nothing was. */
  personOf: (username: string, server: string) => string;
  /** A live session's workspace, by its own name as this device last saw it; null when it never did. */
  workspaceOf: (username: string, server: string) => string | null;
  /** Whether the agent holds a session for that account. */
  isLive: (username: string | undefined, server: string | undefined) => boolean;
  /** The saved accounts could not be read: there may be some this screen cannot list. */
  unreadable: boolean;
  /** How many cards there are; zero is a device with no account on it yet. */
  count: number;
  /** The accounts are known, or the wait for them has passed its cap; until then the screen shows a placeholder. */
  settled: boolean;
}

const MAX_ATTEMPTS: number = 8;
const RETRY_MS: number = 1_500;

export function useFirstScreenAccounts(): FirstScreenAccounts {
  const live: UseOrphanSessionsResult = useOrphanSessions();
  const { sessions: stored, status, load: loadSaved }: SavedAccounts = useSavedAccounts();
  const { loadActiveSessions } = live;
  /** Whether the page has reached an agent: set up, or connected since. */
  const [reached, setReached] = useState<boolean>(FIRST_SCREEN_AGENT.reached);
  /** How many times the connection to an agent has come up since this screen was drawn. */
  const [connections, setConnections] = useState<number>(0);
  useEventListener('on-ws-connection-success', (): void => { setConnections((n: number): number => n + 1); setReached(true); });
  // An account removed elsewhere on the page (Manage accounts) is read again too: its card goes.
  useEventListener(ACCOUNT_REMOVED, (): void => setConnections((n: number): number => n + 1));

  useEffect((): void => {
    loadSaved().catch((error: unknown): void => debugLog('FirstScreen', 'The saved accounts could not be read', error));
  }, [loadSaved, connections]);

  // Whether the page has reached an agent: the wait's cap counts from then (first-screen-settle.ts).
  // A set-up that gave up has not reached one: the card says so at the agent grace instead
  // (first-screen-wait.ts), until a later connection succeeds.
  useEffect((): (() => void) => {
    let live: boolean = true;
    FIRST_SCREEN_AGENT.whenReached().then((): void => { if (live && FIRST_SCREEN_AGENT.reached()) setReached(true); }, (error: unknown): void => debugLog('FirstScreen', 'Waiting for the agent failed', error));
    return (): void => { live = false; };
  }, []);

  // The agent's own accounts, once reached and again per connection: one signed out from the page,
  // or never signed in here, is on no saved list. null until asked; a failed ask lists none of them.
  const [agentAccounts, setAgentAccounts] = useState<readonly AgentAccount[] | null>(null);
  useEffect((): (() => void) | undefined => {
    if (!reached) return undefined;
    let live: boolean = true;
    FIRST_SCREEN_AGENT.accounts().then(
      (found: AgentAccount[]): void => { if (live) setAgentAccounts(found); },
      (error: unknown): void => { debugLog('FirstScreen', "The agent's accounts could not be read", error); if (live) setAgentAccounts((was) => was ?? []); },
    );
    return (): void => { live = false; };
  }, [reached, connections]);

  // The live sessions too, once per connection: the agent now answering may hold other ones.
  useEffect((): void => {
    if (connections === 0) return;
    loadActiveSessions().catch((error: unknown): void => debugLog('FirstScreen', 'Session reload after a connection failed', error));
  }, [loadActiveSessions, connections]);

  // Load sessions, and keep asking while the answer is still "none".
  //
  // `getActiveSessions` is a round trip to the agent -- and in a FOLLOWER tab it is proxied through
  // the leader, so early in startup it legitimately returns an empty list before the session is
  // visible. Asked once, a second tab opened in the same browser showed the signed-out page for
  // good while the first tab held a live workspace. An empty answer during startup is not yet
  // evidence that there are no sessions; it becomes evidence once we have asked for a while. Hence a
  // BOUNDED retry, not a poll: it stops the moment a session appears, and regardless after the window.
  const found: boolean = live.sessions.length > 0;
  useEffect((): (() => void) | undefined => {
    if (found) return undefined;
    let cancelled: boolean = false;
    let attempts: number = 0;
    const load = (): void => {
      if (cancelled) return;
      attempts += 1;
      loadActiveSessions()
        // `loadActiveSessions` logs and keeps the last good list itself; this is the outer net.
        .catch((error: unknown): void => debugLog('FirstScreen', 'Session reload attempt failed', error))
        .finally((): void => {
          if (cancelled || attempts >= MAX_ATTEMPTS) return;
          timer = window.setTimeout(load, RETRY_MS);
        });
    };
    let timer: number = window.setTimeout(load, 0);
    return (): void => { cancelled = true; window.clearTimeout(timer); };
  }, [loadActiveSessions, found]);

  // Known: the agent has answered for its sessions and its accounts, and the saved list has been read (or could not be).
  const known: boolean = live.answered && status !== 'loading' && agentAccounts !== null;
  const settled: boolean = useAccountsSettled(known, reached, ACCOUNTS_WAIT_CAP_MS);
  const saved: SavedAccountCard[] = useMemo((): SavedAccountCard[] => signedOutCards(stored, agentAccounts ?? [], live.sessions, live.answered), [stored, agentAccounts, live.sessions, live.answered]);
  const record = (username: string, server: string): StoredSession | undefined =>
    stored.find((s: StoredSession): boolean => s.username === username && sameAddress(s.serverAddress, server));
  const personOf = (username: string, server: string): string => record(username, server)?.fullName || username;
  const workspaceOf = (username: string, server: string): string | null => rememberedWorkspace(record(username, server));
  const isLive = (username: string | undefined, server: string | undefined): boolean =>
    username !== undefined && server !== undefined && live.sessions.some((session): boolean => session.username === username && sessionIsOnServer(session, server));
  return { live, saved, personOf, workspaceOf, isLive, unreadable: status === 'unreadable', count: live.sessions.length + saved.length, settled };
}
