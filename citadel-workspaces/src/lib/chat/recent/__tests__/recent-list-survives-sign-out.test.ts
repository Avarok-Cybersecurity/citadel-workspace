/**
 * A chat's recently opened documents are kept by the agent, under the account: signing out and
 * back in (a new connection to the same agent) finds them, in order; another account and another
 * chat do not. The agent's LocalDB is faked because it is I/O behind a WebSocket.
 */
import { describe, expect, it } from 'vitest';
import { FakeAgentLocalDb } from '@/lib/host-ports/__tests__/doubles/fake-agent-local-db';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import { chatRecentStore, type RecentPort, type RecentStore } from '../recent-store';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';
import type { ChatPlace } from '../chat-place';

const ALICE: bigint = 7n;
const BOB: bigint = 9n;
const WITH_BOB: ChatPlace = { kind: 'peer', cid: BOB };
const ROOM: ChatPlace = { kind: 'node', nodeId: 'node-room', channelId: 'room' };

function signedIn(agent: FakeAgentLocalDb, owned: readonly bigint[], clock: { now: number }): RecentStore {
  return chatRecentStore({ db: agent.connection(owned), locks: memoryExclusiveLocks(), now: (): number => clock.now });
}

describe('chatRecentStore', () => {
  it('finds the most recently opened first after signing out and back in', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const clock: { now: number } = { now: 1_000 };
    const before: RecentPort = signedIn(agent, [ALICE], clock).forChat(ALICE, WITH_BOB);
    await before.noteOpened({ kind: 'document', id: 'cdoc-a', title: 'Plan' });
    clock.now = 2_000;
    await before.noteOpened({ kind: 'document', id: 'cdoc-b', title: 'Budget' });

    const after: RecentPort = signedIn(agent, [ALICE], clock).forChat(ALICE, WITH_BOB);
    expect((await after.list()).map((r) => [r.id, r.openedAt])).toEqual([['cdoc-b', 2_000], ['cdoc-a', 1_000]]);
  });

  it('keeps each chat and each account apart', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const clock: { now: number } = { now: 5 };
    const store: RecentStore = signedIn(agent, [ALICE, BOB], clock);
    await store.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'file', id: 't1', title: 'a.pdf' });
    expect(await store.forChat(ALICE, ROOM).list()).toEqual([]);
    expect(await store.forChat(BOB, WITH_BOB).list()).toEqual([]);
  });

  it('reads nothing kept as an empty list, and fails loudly on a record in another shape', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const db: LocalDbPort = agent.connection([ALICE]);
    const store: RecentStore = chatRecentStore({ db, locks: memoryExclusiveLocks(), now: (): number => 1 });
    expect(await store.forChat(ALICE, WITH_BOB).list()).toEqual([]);
    await db.set(ALICE, 'chat-recent:7:9', new Uint8Array([0xa0]));
    await expect(store.forChat(ALICE, WITH_BOB).list()).rejects.toThrow(/another layout/);
  });

  it('refuses the device-wide cid 0, which every account on the agent can read', () => {
    const store: RecentStore = chatRecentStore({ db: new FakeAgentLocalDb().connection([0n]), locks: memoryExclusiveLocks(), now: (): number => 1 });
    expect(() => store.forChat(0n, WITH_BOB)).toThrow(/local account/);
  });

  it('a write the agent refuses is an error, not a silently empty list', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const store: RecentStore = signedIn(agent, [ALICE], { now: 1 });
    agent.failWrites = true;
    await expect(store.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'file', id: 't', title: 'x' })).rejects.toThrow(/failed/);
  });
});
