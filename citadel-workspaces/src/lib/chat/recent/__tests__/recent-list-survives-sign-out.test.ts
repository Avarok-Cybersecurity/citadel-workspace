/**
 * A chat's recently opened documents are kept by the agent, under the account: signing out and
 * back in (a new connection to the same agent) finds them, in order; another account and another
 * chat do not. The agent's LocalDB is faked because it is I/O behind a WebSocket.
 */
import { describe, expect, it } from 'vitest';
import { FakeAgentLocalDb } from '@/lib/host-ports/__tests__/doubles/fake-agent-local-db';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import { chatRecentStore, type RecentStore } from '../recent-store';

const ALICE = 7n;
const BOB = 9n;

function signedIn(agent: FakeAgentLocalDb, owned: readonly bigint[], clock: { now: number }): RecentStore {
  return chatRecentStore({ db: agent.connection(owned), locks: memoryExclusiveLocks(), now: (): number => clock.now });
}

describe('chatRecentStore', () => {
  it('finds the most recently opened first after signing out and back in', async () => {
    const agent = new FakeAgentLocalDb();
    const clock = { now: 1_000 };
    const before = signedIn(agent, [ALICE], clock).forChat(ALICE, 'peer:9');
    await before.noteOpened({ kind: 'document', id: 'cdoc-a', title: 'Plan' });
    clock.now = 2_000;
    await before.noteOpened({ kind: 'document', id: 'cdoc-b', title: 'Budget' });

    const after = signedIn(agent, [ALICE], clock).forChat(ALICE, 'peer:9');
    expect((await after.list()).map((r) => [r.id, r.openedAt])).toEqual([['cdoc-b', 2_000], ['cdoc-a', 1_000]]);
  });

  it('keeps each chat and each account apart', async () => {
    const agent = new FakeAgentLocalDb();
    const clock = { now: 5 };
    const store = signedIn(agent, [ALICE, BOB], clock);
    await store.forChat(ALICE, 'peer:9').noteOpened({ kind: 'file', id: 't1', title: 'a.pdf' });
    expect(await store.forChat(ALICE, 'node:room').list()).toEqual([]);
    expect(await store.forChat(BOB, 'peer:9').list()).toEqual([]);
  });

  it('reads nothing kept as an empty list, and fails loudly on a record in another shape', async () => {
    const agent = new FakeAgentLocalDb();
    const db = agent.connection([ALICE]);
    const store = chatRecentStore({ db, locks: memoryExclusiveLocks(), now: (): number => 1 });
    expect(await store.forChat(ALICE, 'peer:9').list()).toEqual([]);
    await db.set(ALICE, 'chat-recent:7:peer:9', new Uint8Array([0xa0]));
    await expect(store.forChat(ALICE, 'peer:9').list()).rejects.toThrow(/another layout/);
  });

  it('refuses the device-wide cid 0, which every account on the agent can read', () => {
    const store = chatRecentStore({ db: new FakeAgentLocalDb().connection([0n]), locks: memoryExclusiveLocks(), now: (): number => 1 });
    expect(() => store.forChat(0n, 'peer:9')).toThrow(/local account/);
  });

  it('a write the agent refuses is an error, not a silently empty list', async () => {
    const agent = new FakeAgentLocalDb();
    const store = signedIn(agent, [ALICE], { now: 1 });
    agent.failWrites = true;
    await expect(store.forChat(ALICE, 'peer:9').noteOpened({ kind: 'file', id: 't', title: 'x' })).rejects.toThrow(/failed/);
  });
});
