/**
 * The lockout of 2026-12-16: after a deploy and an agent restart, the tab reloaded into the new
 * build sat on "Opening your workspace..." and every request it made failed with "Leader failed
 * to send request: Max retries (3) exceeded".
 *
 * Two ways in, both reproduced here with the real election, dispatch and outbound handler:
 *
 * - An old-build leader is executing a request that never finishes (a follower's capabilities
 *   question to a leader whose agent socket is gone waits for a declaration that never comes).
 *   A newer tab opens: the old leader starts handing over, which means taking nothing new, and
 *   waits for that request first -- for ever. It keeps heartbeating, so the newer tab follows it,
 *   and the newer tab's requests are dropped without an ack until the queue gives up.
 * - Every open tab is stale only because a newer build is deployed, and the leader loses its
 *   socket (the agent restarted for its update). No stale tab would lead or open a socket, so
 *   nobody connected again until a reload, and the sign-in list was empty.
 *
 * See two-builds-harness.ts for what is real and what is stood in.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { INTERVAL, TIMEOUT } from '../../timeout-constants';
import { closeAllTabs, leaders, openTab, type Tab } from './two-builds-harness';
import type { AckResult } from '../outbound-queue';

const OLD_SEQ: number = 1_700_000_000;
const NEW_SEQ: number = 1_700_090_000;
/** A request on a socket that is gone: it does not finish while anyone is watching. */
const NEVER_MS: number = 24 * 60 * 60 * 1000;
/** Well inside what a person waits on "Opening your workspace..." before giving up. */
const PATIENCE_MS: number = 20_000;

beforeEach((): void => { vi.useFakeTimers(); localStorage.clear(); });
afterEach((): void => { closeAllTabs(); vi.useRealTimers(); });

async function settledLeader(name: string, seq: number, cid: bigint): Promise<Tab> {
  const tab: Tab = await openTab(name, 'proto2', seq, cid);
  await vi.advanceTimersByTimeAsync(INTERVAL.HEARTBEAT_MS * 3);
  expect(tab.manager.isLeader).toBe(true);
  return tab;
}

describe('an old-build leader stuck on a request that never finishes', () => {
  async function newerTabBesideAStuckLeader(): Promise<{ old: Tab; newer: Tab }> {
    const old: Tab = await settledLeader('old', OLD_SEQ, 31n);
    old.sendTakesMs = NEVER_MS;
    const follower: Tab = await openTab('old-follower', 'proto2', OLD_SEQ, 32n);
    await vi.advanceTimersByTimeAsync(INTERVAL.HEARTBEAT_MS);
    void follower.channel.sendToLeader({ GetSessions: { request_id: 'stuck' } }, 'stuck');
    await vi.advanceTimersByTimeAsync(100);
    const newer: Tab = await openTab('newer', 'proto2', NEW_SEQ, 33n);
    return { old, newer };
  }

  it('hands leadership to the newer tab anyway, within a bounded time', async () => {
    const { old, newer } = await newerTabBesideAStuckLeader();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS);

    expect(old.staleness?.getTabStaleness().stale).toBe(true);
    expect(leaders(), 'the stuck old leader kept leadership from the newer build').toEqual([newer]);
    expect(newer.socketsOpened).toBe(1);
  });

  it('answers the newer tab, rather than dropping its requests until the queue gives up', async () => {
    const { newer } = await newerTabBesideAStuckLeader();
    await vi.advanceTimersByTimeAsync(INTERVAL.HEARTBEAT_MS);

    const answer: Promise<AckResult> = newer.channel.sendToLeader({ GetSessions: { request_id: 'mine' } }, 'mine');
    // Past the queue's last retry, so a dropped request settles as the owner saw it, not as a hang.
    await vi.advanceTimersByTimeAsync(PATIENCE_MS + TIMEOUT.SERVER_REQUEST_MS);

    await expect(answer).resolves.toMatchObject({ status: 'processed' });
    expect(newer.sent).toContainEqual({ GetSessions: { request_id: 'mine' } });
  });
});

describe('tabs that are stale only because a newer build is deployed', () => {
  it('still connect to the agent when the leader loses its socket and no newer tab is open', async () => {
    const first: Tab = await settledLeader('first', OLD_SEQ, 31n);
    const second: Tab = await openTab('second', 'proto2', OLD_SEQ, 32n);
    await vi.advanceTimersByTimeAsync(INTERVAL.HEARTBEAT_MS);
    first.staleness?.markStale('deployed');
    second.staleness?.markStale('deployed');

    // The agent restarts for its update: the leader's socket goes, and it must open another.
    // Stood in by the leadership listener's two halves: close the client, then open one again.
    first.emitter.emit('instance:leader-changed', { isLeader: false, leaderId: '' });
    await vi.advanceTimersByTimeAsync(50);
    expect(first.clientOpen).toBe(false);
    first.emitter.emit('instance:leader-changed', { isLeader: true, leaderId: first.manager.instanceId });
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);

    expect(leaders(), 'every tab refused to lead: nothing could connect until a reload').toHaveLength(1);
    expect(leaders()[0].clientOpen).toBe(true);
  });
});
