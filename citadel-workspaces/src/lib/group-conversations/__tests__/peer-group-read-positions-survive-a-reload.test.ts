/**
 * The faces under a peer group's messages come from positions the other members sent over the
 * wire, which nobody sends again after a reload. So they are kept per account, beside the
 * transcript: back after a reload, never another account's, at most MAX_KEPT per group, and gone
 * when the group goes away for this account (ended, removed, left) and on sign-out.
 *
 * MOCKS, and why: `storage-utils` is a Map round-tripped through `structuredClone` (what IndexedDB
 * does), and `instanceManager` names the signed-in account: the two I/O edges of the store, as in
 * a-group-reaction-survives-a-reload. The bindings, the event bus and the store run for real; a
 * reload is `vi.resetModules()`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { GroupMember } from '@/types/group';

const world: { store: Map<string, unknown>; cid: bigint | null } = vi.hoisted(() => ({
  store: new Map<string, unknown>(), cid: null as bigint | null,
}));
vi.mock('@/lib/storage-utils', () => ({
  dbGet: async (_s: string, k: string): Promise<unknown> => (world.store.has(k) ? structuredClone(world.store.get(k)) : undefined),
  dbPut: async (_s: string, k: string, v: unknown): Promise<void> => { world.store.set(k, structuredClone(v)); },
  dbDelete: async (_s: string, k: string): Promise<void> => { world.store.delete(k); },
  dbKeysWithPrefix: async (_s: string, p: string): Promise<string[]> => [...world.store.keys()].filter((k: string): boolean => k.startsWith(p)),
}));
vi.mock('@/lib/multi-instance/instance-manager', async (importOriginal: () => Promise<typeof import('@/lib/multi-instance/instance-manager')>) => {
  const { instanceManagerWith } = await import('@/test/instance-manager-double');
  const real: typeof import('@/lib/multi-instance/instance-manager') = await importOriginal();
  return { ...real, instanceManager: instanceManagerWith(real.instanceManager, { get cid(): bigint | null { return world.cid; } }) };
});

const GROUP: string = '7:42';
const OTHER_GROUP: string = '7:43';
const ADA: bigint = 7n;
const member = (cid: bigint, username: string): GroupMember => ({ cid, username, roleId: 'member', joinedAt: 0 });
const MEMBERS: GroupMember[] = [member(ADA, 'ada'), member(8n, 'bob'), member(9n, 'cy')];
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

type Reads = typeof import('../group-reads');
type Store = typeof import('../group-read-store');
type Bus = typeof import('@/lib/event-emitter');

/** A fresh tab: modules loaded anew, the reads bound as the group store binds them. */
async function boot(): Promise<{ reads: Reads; store: Store; bus: Bus['eventEmitter']; stop: () => void }> {
  vi.resetModules();
  const reads: Reads = await import('../group-reads');
  const store: Store = await import('../group-read-store');
  const { eventEmitter } = await import('@/lib/event-emitter');
  const stop: () => void = reads.bindGroupReads((): readonly GroupMember[] => MEMBERS);
  return { reads, store, bus: eventEmitter, stop };
}

async function received(bus: Bus['eventEmitter'], groupId: string, readerCid: bigint, upto: string): Promise<void> {
  bus.emit('group:read-received', { groupId, readerCid, upto });
  await settle();
}

const positions = (reads: Reads, groupId: string): [string, string][] => [...reads.peerGroupReads.cursors(groupId)];

describe('a peer group\'s read positions', () => {
  beforeEach((): void => { world.store.clear(); world.cid = ADA; });

  it('are back after a reload, in the order the readers last moved', async () => {
    const first: Awaited<ReturnType<typeof boot>> = await boot();
    await received(first.bus, GROUP, 9n, 'm2');
    await received(first.bus, GROUP, 8n, 'm3');
    first.stop();
    const after: Awaited<ReturnType<typeof boot>> = await boot();
    expect(positions(after.reads, GROUP)).toEqual([]);
    await after.reads.restoreGroupReads(GROUP);
    expect(positions(after.reads, GROUP)).toEqual([['cy', 'm2'], ['bob', 'm3']]);
    after.stop();
  });

  it('are another account\'s business only: a second account in the browser restores none of them', async () => {
    const first: Awaited<ReturnType<typeof boot>> = await boot();
    await received(first.bus, GROUP, 8n, 'm3');
    first.stop();
    world.cid = 70n;
    const after: Awaited<ReturnType<typeof boot>> = await boot();
    await after.reads.restoreGroupReads(GROUP);
    expect(positions(after.reads, GROUP)).toEqual([]);
    after.stop();
  });

  it('give way to a position that arrived while they were being read back', async () => {
    const first: Awaited<ReturnType<typeof boot>> = await boot();
    await received(first.bus, GROUP, 8n, 'm1');
    first.stop();
    const after: Awaited<ReturnType<typeof boot>> = await boot();
    after.reads.peerGroupReads.moveCursor(GROUP, { member: 'bob', upto_message_id: 'm4' });
    await after.reads.restoreGroupReads(GROUP);
    expect(positions(after.reads, GROUP)).toEqual([['bob', 'm4']]);
    after.stop();
  });

  it('are kept at most MAX_KEPT to a group, the most recent', async () => {
    const { store, stop } = await boot();
    const many: [string, string][] = Array.from({ length: store.MAX_KEPT + 30 }, (_: unknown, i: number): [string, string] => [`reader-${i}`, 'm1']);
    await store.keepGroupReads(GROUP, many);
    const kept: readonly (readonly [string, string])[] = await store.loadGroupReads(GROUP);
    expect(kept).toHaveLength(store.MAX_KEPT);
    expect(kept[0][0]).toBe('reader-30');
    expect(kept.at(-1)?.[0]).toBe(`reader-${store.MAX_KEPT + 29}`);
    stop();
  });

  it('go, held and kept, when this account leaves the group, and stay when someone else does', async () => {
    const { reads, store, bus, stop } = await boot();
    await received(bus, GROUP, 8n, 'm3');
    bus.emit('group:member-left', { groupId: GROUP, memberCid: 9n });
    await settle();
    expect(await store.loadGroupReads(GROUP)).toHaveLength(1);
    bus.emit('group:member-left', { groupId: GROUP, memberCid: ADA });
    await settle();
    expect(positions(reads, GROUP)).toEqual([]);
    expect(await store.loadGroupReads(GROUP)).toEqual([]);
    stop();
  });

  it('go when the group ends or this account is removed from it', async () => {
    const { reads, store, bus, stop } = await boot();
    await received(bus, GROUP, 8n, 'm3');
    await received(bus, OTHER_GROUP, 8n, 'm9');
    bus.emit('group:deleted', { groupId: GROUP, byOthers: true });
    await settle();
    expect(positions(reads, GROUP)).toEqual([]);
    expect(await store.loadGroupReads(GROUP)).toEqual([]);
    expect(await store.loadGroupReads(OTHER_GROUP)).toHaveLength(1);
    stop();
  });

  it('go on sign-out, every group of that account and nobody else\'s', async () => {
    const { store, bus, stop } = await boot();
    await received(bus, GROUP, 8n, 'm3');
    await received(bus, OTHER_GROUP, 8n, 'm9');
    world.cid = 70n;
    await received(bus, GROUP, 8n, 'm5');
    await store.forgetAccountReadPositions(ADA);
    expect([...world.store.keys()]).toEqual([`group-reads:70:${GROUP}`]);
    stop();
  });
});
