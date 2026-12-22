/**
 * Found live (work.avarok.net, agent 0.15.34, 2026-12-22): the owner quit the desktop agent and could
 * not sign in in the browser. The page kept treating the quit agent as THE agent, asked the person
 * instead of starting its own, and every request failed against the dead socket. These rows are the
 * presence machine (agent-presence.ts) and the choice's grace (unanswered-grace.ts) over it.
 */
import { describe, expect, it } from 'vitest';
import {
  AGENT_PRESENCE_TIMING, nextPresence, UNKNOWN, verdictWhenUnanswered,
  type AgentPresence, type PresenceEvent, type PresenceTiming,
} from '../agent-presence';
import { settleUnanswered, type Settled } from '../unanswered-grace';
import type { CandidateAttempt, CandidateRun, TransportCandidate } from '../transport-candidates';
import type { UnansweredDecision } from '../installed-agent-evidence';
import { AgentRestartingError } from '../installed-agent-recovery';
import { graceUnderTest, type GraceUnderTest } from './grace-under-test';

const T: PresenceTiming = AGENT_PRESENCE_TIMING;
const known: UnansweredDecision = 'ask-the-person';

const run = (p: AgentPresence, ...events: PresenceEvent[]): AgentPresence => events.reduce(nextPresence, p);
const silentAt = (atMs: number): PresenceEvent => ({ kind: 'dialled', result: 'silent', atMs });
const answersAt = (atMs: number): PresenceEvent => ({ kind: 'dialled', result: 'answers', atMs });
const onInstalled: PresenceEvent = { kind: 'ready', mode: 'loopback' };
const onBrowser: PresenceEvent = { kind: 'ready', mode: 'worker' };

describe('the timing is explicit and ordered', () => {
  it('redials within each grace, and a loss is given longer than a start-up', () => {
    expect(T.redialEveryMs).toBeGreaterThan(0);
    expect(T.graceAtLoadMs).toBeGreaterThanOrEqual(T.redialEveryMs);
    expect(T.graceAfterLossMs).toBeGreaterThan(T.graceAtLoadMs);
  });
});

describe('a desktop agent that is not running at load', () => {
  it('is waited for the start-up grace, then the browser runs Citadel and says why', () => {
    const p: AgentPresence = run(UNKNOWN, silentAt(0));
    expect(verdictWhenUnanswered(p, 'silent', known, 0, T)).toEqual({ kind: 'wait', ms: T.redialEveryMs });
    expect(verdictWhenUnanswered(p, 'silent', known, T.graceAtLoadMs - 1, T)).toEqual({ kind: 'wait', ms: 1 });
    expect(verdictWhenUnanswered(p, 'silent', known, T.graceAtLoadMs, T)).toEqual({ kind: 'start-in-page-agent', afterGrace: true });
    expect(run(p, { kind: 'gave-up' }, onBrowser)).toEqual({ kind: 'browser', why: 'installed-not-running' });
  });

  it('is not waited for where nothing says one lives here: the browser starts at once, with nothing to explain', () => {
    const p: AgentPresence = run(UNKNOWN, silentAt(0));
    expect(verdictWhenUnanswered(p, 'silent', 'start-in-page-agent', 0, T)).toEqual({ kind: 'start-in-page-agent', afterGrace: false });
    expect(run(p, onBrowser)).toEqual({ kind: 'browser', why: 'no-installed-agent' });
  });

  it('asks the person where the browser refused the dial: the agent may be running', () => {
    for (const refusal of ['blocked-by-browser', 'not-allowed-here', 'permission-not-asked'] as const) {
      const p: AgentPresence = run(UNKNOWN, { kind: 'dialled', result: refusal, atMs: 0 });
      expect(p).toEqual(UNKNOWN);
      expect(verdictWhenUnanswered(p, refusal, known, 10 * T.graceAfterLossMs, T)).toEqual({ kind: 'ask-the-person' });
    }
  });
});

describe('a desktop agent lost mid-session', () => {
  it('gets the longer grace, counted from its first silent dial', () => {
    const p: AgentPresence = run(UNKNOWN, onInstalled, silentAt(100));
    expect(p).toEqual({ kind: 'installed-silent', sinceMs: 100, afterLoss: true, gaveUp: false });
    // Dialled again: the grace still counts from the first.
    expect(run(p, silentAt(900))).toBe(p);
    expect(verdictWhenUnanswered(p, 'silent', known, 100 + T.graceAtLoadMs, T).kind).toBe('wait');
    expect(verdictWhenUnanswered(p, 'silent', known, 100 + T.graceAfterLossMs, T)).toEqual({ kind: 'start-in-page-agent', afterGrace: true });
  });

  it('is kept when it answers within the grace: a blip moves nothing', () => {
    expect(run(UNKNOWN, onInstalled, silentAt(0), answersAt(T.redialEveryMs))).toEqual({ kind: 'installed' });
  });
});

describe('a desktop agent that returns while the browser runs Citadel', () => {
  const inBrowser: AgentPresence = run(UNKNOWN, onInstalled, silentAt(0), { kind: 'gave-up' }, onBrowser);

  it('is handed back to, and the page is on it once the hand-back ends', () => {
    const returning: AgentPresence = run(inBrowser, answersAt(60_000));
    expect(returning).toEqual({ kind: 'returning', from: 'installed-not-running' });
    expect(run(returning, onInstalled)).toEqual({ kind: 'installed' });
  });

  it('leaves the browser running Citadel when the hand-back does not take', () => {
    expect(run(inBrowser, answersAt(60_000), onBrowser)).toEqual(inBrowser);
  });

  it('opens the browser agent again at once, with no second grace, when that agent restarts', () => {
    expect(verdictWhenUnanswered(inBrowser, 'silent', known, 0, T)).toEqual({ kind: 'start-in-page-agent', afterGrace: false });
  });
});

describe('a desktop agent that flaps', () => {
  it('gives each outage a grace of its own, so short outages never move the page', () => {
    const p: AgentPresence = run(UNKNOWN, onInstalled, silentAt(0), answersAt(2_000), onInstalled, silentAt(3_000));
    expect(p).toEqual({ kind: 'installed-silent', sinceMs: 3_000, afterLoss: true, gaveUp: false });
    expect(verdictWhenUnanswered(p, 'silent', known, 3_000 + T.graceAfterLossMs - 1, T).kind).toBe('wait');
  });

  it('falls back to the browser when it dies again before the hand-back takes', () => {
    const returning: AgentPresence = run(UNKNOWN, onInstalled, silentAt(0), { kind: 'gave-up' }, onBrowser, answersAt(9_000));
    expect(run(returning, silentAt(9_500))).toEqual({ kind: 'browser', why: 'installed-not-running' });
  });
});

describe('the verdict is not asked about a silence it was not told of', () => {
  it('fails fast rather than guess a grace', () => {
    expect(() => verdictWhenUnanswered(UNKNOWN, 'silent', known, 0, T)).toThrow(/not recorded/);
  });
});

/** A run of the page's candidates in which the installed agent said `installed`. */
function runSaying(installed: CandidateAttempt): CandidateRun {
  return { winner: null, installed };
}

/** Candidates whose installed agent says each of `said` in turn, then the last for ever. */
function candidatesSaying(said: readonly CandidateAttempt[]): { candidates: TransportCandidate[]; dials: () => number } {
  let n: number = 0;
  const candidate: TransportCandidate = {
    id: 'installed', mode: 'loopback', applies: (): boolean => true,
    attempt: async (): Promise<CandidateAttempt> => said[Math.min(n++, said.length - 1)] as CandidateAttempt,
    config: async () => ({ kind: 'loopback-websocket', url: 'ws://127.0.0.1:1' }),
  };
  return { candidates: [candidate], dials: (): number => n };
}

const settle = (first: CandidateAttempt, later: readonly CandidateAttempt[], grace: GraceUnderTest, evidence: UnansweredDecision = known, restarting: boolean = false): Promise<Settled> =>
  settleUnanswered(runSaying(first), { candidates: candidatesSaying(later).candidates, unanswered: async () => evidence, agentRestarting: () => restarting, grace });

describe('the choice through the grace (unanswered-grace.ts)', () => {
  it('waits out the start-up grace in redials, then starts the browser agent', async () => {
    const grace: GraceUnderTest = graceUnderTest();
    expect((await settle('silent', ['silent'], grace)).unanswered).toBe('start-in-page-agent');
    expect(grace.slept.reduce((a: number, b: number): number => a + b, 0)).toBe(T.graceAtLoadMs);
    expect(grace.slept.every((ms: number): boolean => ms <= T.redialEveryMs)).toBe(true);
  });

  it('opens on the desktop agent when it answers a redial within the grace', async () => {
    const grace: GraceUnderTest = graceUnderTest();
    const settled: Settled = await settle('silent', ['answers'], grace);
    expect(settled.run.installed).toBe('answers');
    expect(grace.slept).toEqual([T.redialEveryMs]);
    expect(grace.presence.get()).toEqual({ kind: 'installed' });
  });

  it('reads the browser\u2019s evidence once through the whole grace, not on every redial', async () => {
    const grace: GraceUnderTest = graceUnderTest();
    let reads: number = 0;
    const unanswered = async (): Promise<UnansweredDecision> => { reads += 1; return known; };
    await settleUnanswered(runSaying('silent'), { candidates: candidatesSaying(['silent']).candidates, unanswered, agentRestarting: () => false, grace });
    expect(grace.slept.length).toBeGreaterThan(1);
    expect(reads).toBe(1);
  });

  it('asks at once, without waiting, where the browser refused', async () => {
    const grace: GraceUnderTest = graceUnderTest();
    expect((await settle('blocked-by-browser', ['blocked-by-browser'], grace)).unanswered).toBe('ask-the-person');
    expect(grace.slept).toEqual([]);
  });

  it('leaves an agent restarting for an update to its own wait', async () => {
    await expect(settle('silent', ['silent'], graceUnderTest(), known, true)).rejects.toThrow(AgentRestartingError);
  });
});
