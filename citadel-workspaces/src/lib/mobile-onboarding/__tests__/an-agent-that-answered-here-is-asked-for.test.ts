// @vitest-environment node
/**
 * A browser whose agent claimed the accounts while the installed agent restarted, and whose
 * mirrors were refused from then on, names its own agent as the store's last writer; so did the
 * page that last ran it. Either way the in-page agent started unasked at every restart. That an
 * installed agent ever answered here outranks both.
 *
 * The reads are the page's I/O (IndexedDB, the standby's manifest), stood in for here; the
 * decision and the order of the reads run unmocked.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { unansweredFrom, type UnansweredReads } from '../page-transport-config';
import { rememberingAnswers } from '../page-loopback';
import type { CandidateAttempt, TransportCandidate } from '../transport-candidates';
import type { StoreLease } from '../installed-lease';

vi.mock('../lane-seams', () => ({ mobileSeam: (): null => null }));

type CountedReads = UnansweredReads & { leaseRead: () => number };

function reads(over: Partial<UnansweredReads>): CountedReads {
  let leaseReads: number = 0;
  return {
    personChoseTheBrowser: (): boolean => false,
    givenAway: async (): Promise<null> => null,
    answeredHere: async (): Promise<boolean> => false,
    storedHashes: async (): Promise<boolean> => false,
    inPageAgent: true,
    lastReady: () => 'undecided',
    storeLease: async (): Promise<StoreLease> => { leaseReads += 1; return { holder: 'in-page-agent', expiresAtMs: null }; },
    dated: (): void => undefined,
    datedAsGiven: (): void => undefined,
    leaseRead: (): number => leaseReads,
    ...over,
  };
}

describe('an installed agent that answered on this browser before', () => {
  it('is asked for where the store names the in-page agent as its last writer', async () => {
    expect(await unansweredFrom(reads({ answeredHere: async () => true }))).toBe('ask-the-person');
  });

  it('is asked for where the page last ran its in-page agent, without starting a standby to read the store', async () => {
    const r: CountedReads = reads({ answeredHere: async () => true, lastReady: () => 'worker' });
    expect(await unansweredFrom(r)).toBe('ask-the-person');
    expect(r.leaseRead()).toBe(0);
  });

  it('leaves a browser that never saw one to start its own agent', async () => {
    expect(await unansweredFrom(reads({}))).toBe('start-in-page-agent');
    expect(await unansweredFrom(reads({ lastReady: () => 'worker' }))).toBe('start-in-page-agent');
  });

  it('gives way to the person choosing the browser', async () => {
    expect(await unansweredFrom(reads({ answeredHere: async () => true, personChoseTheBrowser: () => true }))).toBe('start-in-page-agent');
  });
});

describe('a dial of the installed agent', () => {
  const candidate: (result: CandidateAttempt) => TransportCandidate = (result: CandidateAttempt): TransportCandidate => ({
    id: 'loopback-websocket',
    mode: 'loopback',
    applies: (): boolean => true,
    attempt: async (): Promise<CandidateAttempt> => result,
    config: (): Promise<never> => Promise.reject(new Error('not opened in this test')),
  });

  it('that answers is remembered as an answer here', async () => {
    const answered: Mock<(c: TransportCandidate) => void> = vi.fn();
    await rememberingAnswers(candidate('answers'), answered).attempt();
    expect(answered).toHaveBeenCalledTimes(1);
  });

  it('that does not answer is not', async () => {
    const answered: Mock<(c: TransportCandidate) => void> = vi.fn();
    await rememberingAnswers(candidate('silent'), answered).attempt();
    expect(answered).not.toHaveBeenCalled();
  });
});
