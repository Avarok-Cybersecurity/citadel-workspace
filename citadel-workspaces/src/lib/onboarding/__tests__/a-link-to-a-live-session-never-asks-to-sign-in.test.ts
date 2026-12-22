/**
 * Owner report, 2026-12-22: with the agent running, a click on the account's row in the menu bar,
 * or on one of its notices, opened sign-in "despite it saying I'm already logged in"; signing in
 * then went to the workspace and the call or message the link was for was forgotten.
 *
 * Two causes, each pinned here:
 *  1. The link opened sign-in when 2.5 s passed without the session list, though the agent was
 *     reached and answering: a new tab's first session query routinely takes longer. The deadline
 *     is for an agent the page cannot reach (a permission prompt still open), not a slow answer.
 *  2. The target was held in a module variable, so anything that reloaded the page between the
 *     link and the workspace (a sign-in, a claim that reloads) dropped it.
 *
 * Real: the decision and the stash. The agent's answer, its reachability and the deadline are the
 * page's I/O boundary, resolved by hand here; storage is jsdom's sessionStorage.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { openAccountLink, type AccountLinkIO, type LinkableSession } from '../open-account-link';
import type { AccountLink } from '../account-link';

interface Session extends LinkableSession { cid: bigint }
type LinkTargetModule = typeof import('../link-target');

const flush: () => Promise<void> = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const bench: AccountLink = { username: 'bench', open: { kind: 'call', peerCid: 9n } };
const live: Session = { cid: 7n, username: 'bench', server_address: 'mac2.work.avarok.net', server_host: null };

describe('an account link with the agent reached', () => {
  it('waits for the session list past the deadline, and switches without sign-in', async () => {
    let answer: (s: Session[]) => void = () => undefined;
    let reach: () => void = () => undefined;
    let passDeadline: () => void = () => undefined;
    const loginFor: string[] = [];
    const switched: Session[] = [];
    const io: AccountLinkIO<Session> = {
      listSessions: () => new Promise((resolve) => { answer = (sessions: Session[]): void => resolve({ ok: true, sessions }); }),
      agentReached: () => new Promise<void>((resolve) => { reach = resolve; }),
      signInDeadline: () => new Promise<void>((resolve) => { passDeadline = resolve; }),
      switchTo: async (s: Session): Promise<void> => { switched.push(s); },
      endSession: async (): Promise<void> => undefined,
      login: (u: string): void => { loginFor.push(u); },
    };
    const done: Promise<unknown> = openAccountLink(bench, io);
    reach();
    await flush();
    passDeadline();
    await flush();
    expect(loginFor, 'no sign-in while a reached agent is still answering').toEqual([]);
    answer([live]);
    await done;
    expect(loginFor).toEqual([]);
    expect(switched).toEqual([live]);
  });
});

describe("the link's target", () => {
  beforeEach(() => sessionStorage.clear());

  it('survives a reload of the page between the link and the workspace', async () => {
    const before: LinkTargetModule = await import('../link-target');
    before.stashLinkTarget({ kind: 'conversation', peerCid: 42n });
    vi.resetModules();
    const after: LinkTargetModule = await import('../link-target');
    expect(after.takeLinkTarget(['conversation', 'call'])).toEqual({ kind: 'conversation', peerCid: 42n });
    expect(after.takeLinkTarget(['conversation', 'call'])).toBeNull();
  });

  it('is re-checked when read back: a tampered value opens nothing', async () => {
    const linkTarget: LinkTargetModule = await import('../link-target');
    linkTarget.stashLinkTarget({ kind: 'requests' });
    for (let i: number = 0; i < sessionStorage.length; i += 1) {
      const key: string | null = sessionStorage.key(i);
      if (key !== null) sessionStorage.setItem(key, sessionStorage.getItem(key)!.replace('requests', 'node:../../x'));
    }
    expect(linkTarget.takeLinkTarget(['requests', 'node'])).toBeNull();
  });
});
