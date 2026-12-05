/**
 * Recently opened, across chats, is read from the chats' own recent lists: one store. Opening in a
 * direct chat, a node channel and the scratchpad lists all three, newest first, each with its chat,
 * after signing out and back in; another account sees none of them. The index that says which
 * chats have a list names chats only, never a document, so nothing in it can disagree with a chat.
 * The agent's LocalDB is faked because it is I/O behind a WebSocket.
 */
import { describe, expect, it } from 'vitest';
import { decode } from 'cbor-x';
import { FakeAgentLocalDb } from '@/lib/host-ports/__tests__/doubles/fake-agent-local-db';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import type { LocalDbPort } from '@/lib/host-ports/agent-local-db';
import { chatRecentStore, type RecentStore } from '../recent-store';
import type { ChatPlace } from '../chat-place';
import type { OpenedAcross } from '../recent-index';

const ALICE: bigint = 7n;
const CAROL: bigint = 8n;
const WITH_BOB: ChatPlace = { kind: 'peer', cid: 9n };
const DESIGN: ChatPlace = { kind: 'node', nodeId: 'node-design', channelId: 'chan-design' };
const NOTES: ChatPlace = { kind: 'scratchpad', cid: ALICE };

function signedIn(agent: FakeAgentLocalDb, clock: { now: number }, owned: readonly bigint[] = [ALICE, CAROL]): RecentStore {
  return chatRecentStore({ db: agent.connection(owned), locks: memoryExclusiveLocks(), now: (): number => clock.now });
}

const shown = (items: readonly OpenedAcross[]): [string, string, string][] =>
  items.map((i: OpenedAcross): [string, string, string] => [i.title, i.place.kind, String(i.openedAt)]);

describe('Recently opened across chats', () => {
  it('lists what was opened in every chat, newest first, after signing out and back in', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const clock: { now: number } = { now: 1_000 };
    const before: RecentStore = signedIn(agent, clock);
    await before.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Launch plan' });
    clock.now = 2_000;
    await before.forChat(ALICE, DESIGN).noteOpened({ kind: 'file', id: 't-logo', title: 'logo.svg' });
    clock.now = 3_000;
    await before.forChat(ALICE, NOTES).noteOpened({ kind: 'document', id: 'cdoc-todo', title: 'To do' });
    clock.now = 4_000;
    await before.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'document', id: 'cdoc-budget', title: 'Budget' });

    const after: readonly OpenedAcross[] = await signedIn(agent, clock).across(ALICE);
    expect(shown(after)).toEqual([
      ['Budget', 'peer', '4000'], ['To do', 'scratchpad', '3000'], ['logo.svg', 'node', '2000'], ['Launch plan', 'peer', '1000'],
    ]);
    expect(after[2]?.place).toEqual(DESIGN);
    expect(await signedIn(agent, clock).across(CAROL)).toEqual([]);
  });

  it('reads each document from its chat, so a reopen under a new name shows the new name', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const clock: { now: number } = { now: 10 };
    const store: RecentStore = signedIn(agent, clock);
    await store.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });
    clock.now = 20;
    await store.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan, final' });
    expect(shown(await store.across(ALICE))).toEqual([['Plan, final', 'peer', '20']]);
    expect((await store.forChat(ALICE, WITH_BOB).list()).map((r) => r.title)).toEqual(['Plan, final']);
  });

  it('keeps no document in the index: it names chats and when, nothing a chat list holds', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const db: LocalDbPort = agent.connection([ALICE]);
    const store: RecentStore = chatRecentStore({ db, locks: memoryExclusiveLocks(), now: (): number => 5 });
    await store.forChat(ALICE, WITH_BOB).noteOpened({ kind: 'document', id: 'cdoc-plan', title: 'Plan' });
    await store.forChat(ALICE, DESIGN).noteOpened({ kind: 'file', id: 't-logo', title: 'logo.svg' });
    const index: { readonly value: Uint8Array } | null = await db.get(ALICE, 'chat-recent:7:#index');
    const record: { store_version: number; chats: Record<string, unknown>[] } = decode(index?.value ?? new Uint8Array()) as { store_version: number; chats: Record<string, unknown>[] };
    expect(record.chats.map((c) => Object.keys(c).sort())).toEqual([['opened_at', 'place'], ['opened_at', 'place']]);
    expect(JSON.stringify(record.chats, (_k: string, v: unknown): unknown => (typeof v === 'bigint' ? v.toString() : v))).not.toMatch(/Plan|logo|cdoc|t-logo/);
  });

  it('an index in a shape it does not write is an error, never an empty list', async () => {
    const agent: FakeAgentLocalDb = new FakeAgentLocalDb();
    const db: LocalDbPort = agent.connection([ALICE]);
    await db.set(ALICE, 'chat-recent:7:#index', new Uint8Array([0xa0]));
    await expect(chatRecentStore({ db, locks: memoryExclusiveLocks(), now: (): number => 1 }).across(ALICE)).rejects.toThrow(/another layout/);
  });

  it('refuses the device-wide cid 0 here too', async () => {
    const store: RecentStore = chatRecentStore({ db: new FakeAgentLocalDb().connection([0n]), locks: memoryExclusiveLocks(), now: (): number => 1 });
    await expect(store.across(0n)).rejects.toThrow(/local account/);
  });
});
