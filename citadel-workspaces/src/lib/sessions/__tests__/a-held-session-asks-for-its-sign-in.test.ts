/**
 * What a switch says about a session the agent will not simply hand over. Three answers, side by
 * side: another window has it (offered, "open here too?"), no window has it and this browser kept
 * no token (its sign-in, at once, and nothing about another window), and no session at all.
 *
 * Reported by an end-to-end run: with the browser's storage cleared, choosing one's own account
 * said it was "open in another window". No window had it.
 *
 * Stood in: the agent's answer to a claim, in the words it uses; the selection a claim goes on to.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToastOptions } from '@/hooks/use-toast';

const h: { refusal: (onlyIfOrphaned: boolean) => string } = vi.hoisted(() => ({ refusal: (): string => '' }));

vi.mock('@/lib/websocket-service', () => ({
  websocketService: { claimSession: async (_cid: bigint, orphaned: boolean): Promise<void> => { throw new Error(h.refusal(orphaned)); } },
}));
vi.mock('../attach-session', () => ({ browserAttach: {}, joinWithRememberedToken: async (): Promise<boolean> => false }));
vi.mock('@/lib/tab-context', () => ({ setSelectedUser: async (): Promise<void> => {} }));
vi.mock('@/lib/post-auth-setup', () => ({ postAuthSetup: async (): Promise<void> => {} }));

import { switchToSession, type SwitchTarget } from '../switch-to-session';
import { takeoverPrompt } from '../takeover';
import type { DirectSignIn } from '../sign-in-request';
import { signOutRefusal } from '@/components/orphan-session-disconnect';
import { claimSessionForThisTab, type ClaimOutcome } from '../claim-session';

const target: SwitchTarget = {
  cid: 7n, username: 'alice', server_address: '192.0.2.7:443', server_host: 'bench.work.avarok.net', workspaceName: 'Bench', storedSessionIndex: -1,
};
const HELD: string = 'Session 7 is held, and this browser kept no token for it';

interface Seen { toasts: ToastOptions[]; asked: string[]; signIns: DirectSignIn[]; joins: string[]; navigated: string[] }

async function choose(): Promise<Seen> {
  const seen: Seen = { toasts: [], asked: [], signIns: [], joins: [], navigated: [] };
  await switchToSession(target, {
    navigate: (path: string): void => { seen.navigated.push(path); },
    toast: (o: ToastOptions): void => { seen.toasts.push(o); },
    confirm: async (q: { title: string }): Promise<boolean> => { seen.asked.push(q.title); return true; },
    signInAs: (name: string): void => { seen.joins.push(name); },
    signInAgain: (request: DirectSignIn): void => { seen.signIns.push(request); },
  });
  return seen;
}
const said = (seen: Seen): string => [...seen.toasts.map((t: ToastOptions) => `${t.title} ${t.description ?? ''}`), ...seen.asked, ...seen.signIns.map((s) => s.notice)].join('\n');

beforeEach(() => { h.refusal = (): string => HELD; });

describe('choosing an account whose session is not simply handed over', () => {
  it('no window has it: the sign-in opens at once, for that account and server, with the true reason', async () => {
    const seen: Seen = await choose();
    expect(seen.signIns).toEqual([{
      kind: 'still-signed-in', username: 'alice', server: 'bench.work.avarok.net',
      notice: "alice on bench.work.avarok.net is still signed in. Confirm it's you to open it in this browser.",
    }]);
    expect(seen.asked, 'no question first').toEqual([]);
    expect(said(seen)).not.toMatch(/another|window|signed out|ended/i);
    expect(seen.toasts.at(-1)?.title, 'not left saying "Reconnecting"').toBe('Sign in to continue');
    expect(seen.toasts.at(-1)?.variant).not.toBe('destructive');
    expect(new Set(seen.toasts.map((t) => t.id)).size).toBe(1);
    expect(seen.navigated).toEqual([]);
  });

  it('another window has it: the question stays', async () => {
    h.refusal = (orphaned: boolean): string => (orphaned ? 'Session 7 is not orphaned' : 'Session 7 is in use by another connection');
    const seen: Seen = await choose();
    expect(seen.asked).toEqual([takeoverPrompt('alice').title]);
    expect(seen.joins).toEqual(['alice']);
    expect(seen.signIns).toEqual([]);
  });

  it('the agent has none: signed out, as before', async () => {
    h.refusal = (): string => 'Session 7 not found';
    const seen: Seen = await choose();
    expect(seen.signIns.map((s) => s.kind)).toEqual(['signed-out']);
    expect(seen.asked).toEqual([]);
  });
});

describe('signing out of it', () => {
  it('is refused with what to do, and names another window only when one has it', async () => {
    const held: ClaimOutcome = await claimSessionForThisTab(7n);
    expect(signOutRefusal(held)).toBe("Open this account here first to confirm it's you, then try again.");
    expect(signOutRefusal({ status: 'held-by-another-connection' })).toMatch(/another browser window/);
    expect(signOutRefusal({ status: 'claimed' })).toBeNull();
  });
});
