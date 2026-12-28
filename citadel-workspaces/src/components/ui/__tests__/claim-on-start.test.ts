/**
 * Page start resumes what the agent holds: it retries an agent that is not up
 * yet, and it does not adopt a session another browser holds.
 *
 * No mocks: the I/O is injected, and the doubles below are the agent's answers.
 */
import { describe, it, expect } from 'vitest';
import { claimOnStart, type StartClaim, type StartClaimIO, type StartRetry } from '../claim-on-start';
import type { ExpectedSession } from '@/lib/sessions/expected-session';
import type { OwnKeyReturn } from '@/lib/device-pairing/return-with-own-key';
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import type { ClaimOutcome } from '@/lib/sessions/claim-session';
import type { SessionInformation, SignedOutSession } from 'citadel-workspace-client-ts';

const ALICE: SessionInformation = { cid: 7n, username: 'alice0924', server_address: 'work.example.net:12349' } as SessionInformation;
// Test policy: four attempts, so a double that fails the first three still reaches an answer.
const RETRY: StartRetry = { maxAttempts: 4, baseDelayMs: 1000, maxDelayMs: 8000 };

// Test policy: short, and unlike RETRY, so a test can tell which schedule was slept.
const WAIT: StartRetry = { maxAttempts: 5, baseDelayMs: 250, maxDelayMs: 4000 };

/** Where in the recorded waits the device's own key was used. */
const OWN_KEY_MARK: number = -1;

interface Recorded { io: StartClaimIO; sleeps: number[]; selected: SessionInformation[]; forgotten: () => number }

function agent(answers: {
  readyAfter?: number;
  answeredAfter?: number;
  sessions?: SessionInformation[];
  claim?: ClaimOutcome;
  /** The claim is refused with this error instead of answered. */
  refuse?: Error;
  /** The session an in-page agent may still be signing in. */
  expected?: ExpectedSession;
  /** The query from which the agent lists `sessions`; before it, it answers an empty list. */
  listedFrom?: number;
  signedOut?: SignedOutSession[];
  /** What this device's own key does; `listedFrom` is then the query after it. */
  ownKey?: OwnKeyReturn;
}): Recorded {
  let readyCalls: number = 0;
  let queryCalls: number = 0;
  const sleeps: number[] = [];
  const selected: SessionInformation[] = [];
  let forgotten: number = 0;
  const io: StartClaimIO = {
    ready: async (): Promise<boolean> => ++readyCalls > (answers.readyAfter ?? 0),
    activeSessions: async (): Promise<ActiveSessionsResult> => {
      if (++queryCalls <= (answers.answeredAfter ?? 0)) return { ok: false, sessions: [], signedOut: [] };
      const listed: boolean = queryCalls >= (answers.listedFrom ?? 0);
      return { ok: true, sessions: listed ? answers.sessions ?? [ALICE] : [], signedOut: answers.signedOut ?? [] };
    },
    expected: async (): Promise<ExpectedSession | null> => answers.expected ?? null,
    returnWithOwnKey: async (): Promise<OwnKeyReturn> => { sleeps.push(OWN_KEY_MARK); return answers.ownKey ?? { kind: 'no-key' }; },
    selection: async (): Promise<null> => null,
    clearSelection: async (): Promise<void> => {},
    select: async (s: SessionInformation): Promise<void> => { selected.push(s); },
    claim: async (): Promise<ClaimOutcome> => {
      if (answers.refuse) throw answers.refuse;
      return answers.claim ?? { status: 'claimed' };
    },
    sleep: async (ms: number): Promise<void> => { sleeps.push(ms); },
    forgetSessions: (): void => { forgotten += 1; },
  };
  return { io, sleeps, selected, forgotten: (): number => forgotten };
}

describe('resuming at page start', () => {
  it('retries, with backoff, an agent whose socket failed on the first try', async () => {
    const a: Recorded = agent({ readyAfter: 2 });
    const result: StartClaim = await claimOnStart(a.io, RETRY, WAIT);
    expect(result).toEqual({ kind: 'claimed', cid: 7n, username: 'alice0924', server: 'work.example.net:12349' });
    expect(a.sleeps).toEqual([1000, 2000]);
    expect(a.selected).toEqual([ALICE]);
  });

  it('retries a session query that went unanswered instead of concluding "no sessions"', async () => {
    const a: Recorded = agent({ answeredAfter: 1 });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'claimed', cid: 7n, username: 'alice0924', server: 'work.example.net:12349' });
  });

  it('says the agent was unreachable only after every attempt', async () => {
    const a: Recorded = agent({ readyAfter: 99 });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'agent-unreachable' });
    expect(a.sleeps).toHaveLength(RETRY.maxAttempts - 1);
    expect(a.selected).toEqual([]);
  });

  it('does not adopt a session another browser holds, and names whose it is', async () => {
    const a: Recorded = agent({ claim: { status: 'held-by-another-connection' } });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'held-by-another-connection', username: 'alice0924' });
    expect(a.selected).toEqual([]);
  });

  it('names the account and its server when the agent wants a proof before it opens the session', async () => {
    const a: Recorded = agent({ claim: { status: 'needs-sign-in' }, sessions: [{ ...ALICE, server_host: 'acme.work.example.net' }] });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'needs-sign-in', username: 'alice0924', server: 'acme.work.example.net' });
    expect(a.selected).toEqual([]);
  });

  it('reports an answered empty list as nothing to claim', async () => {
    expect(await claimOnStart(agent({ sessions: [] }).io, RETRY, WAIT)).toEqual({ kind: 'nothing-to-claim' });
  });

  // The agent's refusal, verbatim from its log, for a session it was reconnecting to a
  // server that still held the old one: it removed the session and then said this.
  it('reports a session the agent ended as ended, naming the account and its server', async () => {
    const refuse: Error = new Error('Session 7 is not claimable: SDK session is disconnected');
    const a: Recorded = agent({ refuse, sessions: [{ ...ALICE, server_host: 'acme.work.example.net' }] });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'session-ended', username: 'alice0924', server: 'acme.work.example.net', reason: refuse.message });
    expect(a.selected).toEqual([]);
    // Live, the landing page then switched to it from the cached list and failed "not found".
    expect(a.forgotten()).toBe(1);
  });

  it('names the resolved address when the agent predates server_host', async () => {
    const refuse: Error = new Error('Session 7 is not claimable: SDK session is disconnected');
    expect(await claimOnStart(agent({ refuse }).io, RETRY, WAIT)).toEqual({ kind: 'session-ended', username: 'alice0924', server: 'work.example.net:12349', reason: refuse.message });
  });

  it('still throws a refusal it does not recognise', async () => {
    await expect(claimOnStart(agent({ refuse: new Error('stream closed') }).io, RETRY, WAIT)).rejects.toThrow('stream closed');
  });
});

/**
 * The in-page agent dies with the page, and the next one signs its kept sessions in again while
 * the page is already asking. It answered "no sessions" 20-40 ms after it was ready, 8 reloads of
 * 8, and each landed on /connect with the person still signed in.
 */
describe('a session the in-page agent is still signing in', () => {
  const EXPECTED: ExpectedSession = { cid: 7n, username: 'alice0924', server: 'acme.work.example.net' };
  const BOB: SessionInformation = { cid: 8n, username: 'bob0924', server_address: 'work.example.net:12349' } as SessionInformation;

  it('is waited for, and claimed once it is listed', async () => {
    const a: Recorded = agent({ expected: EXPECTED, listedFrom: 3 });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'claimed', cid: 7n, username: 'alice0924', server: 'work.example.net:12349' });
    expect(a.sleeps).toEqual([250, 500]);
    // Each wait asks the agent, not the list cached before it.
    expect(a.forgotten()).toBe(2);
  });

  it('is waited for while another account is listed already, which is not a substitute', async () => {
    const a: Recorded = agent({ expected: EXPECTED, sessions: [BOB] });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'not-back-yet', expected: EXPECTED });
    expect(a.selected).toEqual([]);
  });

  it('is reported as not back, never as nothing to claim, when the wait runs out', async () => {
    const a: Recorded = agent({ expected: EXPECTED, sessions: [] });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'not-back-yet', expected: EXPECTED });
    expect(a.sleeps).toEqual([250, 500, 1000, OWN_KEY_MARK, 2000]);
  });

  it('ends the wait at once when the agent says the server signed it out', async () => {
    const out: SignedOutSession = { cid: 7n, username: 'alice0924', reason: 'the resume credential was refused' };
    const a: Recorded = agent({ expected: EXPECTED, sessions: [], signedOut: [out] });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({
      kind: 'session-ended', username: 'alice0924', server: 'acme.work.example.net', reason: out.reason,
    });
    expect(a.sleeps).toEqual([]);
  });

  it('goes on waiting through a query that went unanswered', async () => {
    const a: Recorded = agent({ expected: EXPECTED, listedFrom: 4, answeredAfter: 0 });
    const answered: StartClaimIO['activeSessions'] = a.io.activeSessions;
    let asked: number = 0;
    const io: StartClaimIO = { ...a.io, activeSessions: async () => (++asked === 2 ? { ok: false, sessions: [], signedOut: [] } : answered()) };
    expect((await claimOnStart(io, RETRY, WAIT)).kind).toBe('claimed');
  });

  it('signs in with a key this device holds, once a kept sign-in has had its time, and claims that', async () => {
    const a: Recorded = agent({ expected: EXPECTED, listedFrom: 5, ownKey: { kind: 'signed-in' } });
    expect((await claimOnStart(a.io, RETRY, WAIT)).kind).toBe('claimed');
    // Asked again at once: the sign-in was the wait.
    expect(a.sleeps).toEqual([250, 500, 1000, OWN_KEY_MARK]);
  });

  it('asks for a sign-in, with the reason, when the server does not take that key', async () => {
    const a: Recorded = agent({ expected: EXPECTED, sessions: [], ownKey: { kind: 'refused', reason: 'removed' } });
    expect(await claimOnStart(a.io, RETRY, WAIT)).toEqual({ kind: 'session-ended', username: 'alice0924', server: 'acme.work.example.net', reason: 'removed' });
  });
});
