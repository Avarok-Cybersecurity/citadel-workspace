/**
 * What is kept of a desktop: per account and per space, on this device, and nothing of one space
 * reaches another. Real: the rules, the codec, the store and its lock turns, over a Map where
 * IndexedDB would be (values pass through structuredClone, as IndexedDB's do, so a bigint CID
 * is kept as one).
 */
import { describe, expect, it } from 'vitest';
import { memoryExclusiveLocks } from '@/lib/storage/__tests__/doubles/memory-locks';
import { DESK_RECORD_VERSION, keptDeskRecord, readDeskRecord } from '../desk-codec';
import { MAX_DESKS, MAX_RECENTS, withOpened, type DeskMemory, type RecentApp } from '../desk-memory';
import { deskStore, type DeskStore, type DesksPort } from '../desk-store';
import { added, EMPTY_STRIP, openedFrom, type Strip } from '../strip';
import { mergeRecents } from '../recents';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, type DeskState } from '../window-types';
import type { RecentFile } from '@/lib/recent-files/recent-file';

function store(records: Map<string, unknown> = new Map<string, unknown>(), reported: unknown[] = []): DeskStore {
  let clock: number = 0;
  return deskStore({
    records: {
      keyOf: (account: bigint): string => `desk:${account.toString()}`,
    barKeyOf: (account: bigint): string => `desk:${account.toString()}#start-bar`,
      keys: async (): Promise<readonly string[]> => [...records.keys()],
      get: async (key: string): Promise<unknown> => (records.has(key) ? structuredClone(records.get(key)) : undefined),
      put: async (key: string, value: unknown): Promise<void> => { records.set(key, structuredClone(value)); },
    },
    locks: memoryExclusiveLocks(),
    now: (): number => { clock += 1; return clock; },
    report: (error: unknown): void => { reported.push(error); },
  });
}

/** One desktop of an account, read and written through the port that has them all. */
const one = (device: DeskStore, account: bigint, id: string): { load: () => Promise<DeskMemory | null>; save: (memory: DeskMemory) => Promise<void> } => {
  const port: DesksPort = device.desksOf(account);
  return { load: async (): Promise<DeskMemory | null> => (await port.load()).on.get(id) ?? null, save: (memory: DeskMemory): Promise<void> => port.save({ strip: EMPTY_STRIP, on: new Map([[id, memory]]), dropped: [] }) };
};

const DESK: DeskState = deskReducer(deskReducer(EMPTY_DESK, { kind: 'open', app: { kind: 'files' }, reuse: false }, { w: 1200, h: 700 }), { kind: 'open', app: { kind: 'app', appId: 'com.acme.kanban' }, reuse: false }, { w: 1200, h: 700 });
const MEMORY: DeskMemory = { desk: DESK, recents: [{ app: { kind: 'files' }, at: 5 }], folder: { storage: { kind: 'peer', cid: 18446744073709551557n }, path: '/Plans' }, home: null };

describe('a desktop kept on this device', () => {
  it('comes back as it was left: windows, places, order, the last folder and its bigint CID', async () => {
    const device: DeskStore = store();
    await one(device, 7n, 'n1').save(MEMORY);
    expect(await one(device, 7n, 'n1').load()).toEqual(MEMORY);
  });

  it('is one account\'s, in one space: another space and another account start with nothing', async () => {
    const device: DeskStore = store();
    await one(device, 7n, 'n1').save(MEMORY);
    expect(await one(device, 7n, 'n2').load()).toBeNull();
    expect(await one(device, 9n, 'n1').load()).toBeNull();
    expect((): unknown => one(device, 0n, 'n1')).toThrow(/signed-in account/);
  });

  it('keeps two spaces apart when both are saved', async () => {
    const device: DeskStore = store();
    await Promise.all([one(device, 7n, 'n1').save(MEMORY), one(device, 7n, 'n2').save({ ...MEMORY, folder: null })]);
    expect((await one(device, 7n, 'n1').load())?.folder).toEqual(MEMORY.folder);
    expect((await one(device, 7n, 'n2').load())?.folder).toBeNull();
  });

  it('forgets the space left longest once there are too many, and a space that was deleted', async () => {
    const device: DeskStore = store();
    for (let i: number = 0; i <= MAX_DESKS; i += 1) await one(device, 7n, `n${i}`).save(MEMORY);
    expect(await one(device, 7n, 'n0').load()).toBeNull();
    expect(await one(device, 7n, 'n1').load()).not.toBeNull();
    await device.forgetNodes(['n1']);
    expect(await one(device, 7n, 'n1').load()).toBeNull();
    expect(await one(device, 7n, 'n2').load()).not.toBeNull();
  });

  it('starts again, and says so, when the record cannot be read', async () => {
    const reported: unknown[] = [];
    const records: Map<string, unknown> = new Map<string, unknown>([['desk:7', { store_version: DESK_RECORD_VERSION + 1, nodes: [] }]]);
    expect(await one(store(records, reported), 7n, 'n1').load()).toBeNull();
    expect(String(reported[0])).toMatch(/another layout/);
  });

  it.each<[string, (kept: Record<string, unknown>) => void]>([
    ['a window with no size', (n): void => { ((n.desk as { windows: { rect: unknown }[] }).windows[0]).rect = { x: 0, y: 0 }; }],
    ['two windows with one id', (n): void => { const w: { id: number }[] = (n.desk as { windows: { id: number }[] }).windows; w[0].id = w[1].id; }],
    ['the keyboard on a window that is not there', (n): void => { (n.desk as { focused: number }).focused = 99; }],
    ['a CID that is not a bigint', (n): void => { (n.folder as { storage: unknown }).storage = { kind: 'peer', cid: '12' }; }],
    ['an app with no id', (n): void => { (n.recents as unknown[])[0] = { app: { kind: 'app' }, at: 1 }; }],
  ])('refuses %s', (_what: string, spoil: (kept: Record<string, unknown>) => void) => {
    const kept: { nodes: Record<string, unknown>[] } = structuredClone(keptDeskRecord({ nodes: [{ node: 'n1', memory: MEMORY, at: 1 }], style: null, themes: [], strip: EMPTY_STRIP })) as { nodes: Record<string, unknown>[] };
    expect(readDeskRecord(structuredClone(kept))).toEqual({ nodes: [{ node: 'n1', memory: MEMORY, at: 1 }], style: null, themes: [], strip: EMPTY_STRIP });
    spoil(kept.nodes[0]);
    expect((): unknown => readDeskRecord(kept)).toThrow(/not in the shape/);
  });
});

describe('what was opened lately', () => {
  it('puts an app first each time it is opened, once, and never the launcher', () => {
    let recents: readonly RecentApp[] = [];
    recents = withOpened(recents, { kind: 'files' }, 1);
    recents = withOpened(recents, { kind: 'app', appId: 'a' }, 2);
    recents = withOpened(recents, { kind: 'files' }, 3);
    recents = withOpened(recents, { kind: 'launcher' }, 4);
    expect(recents).toEqual([{ app: { kind: 'files' }, at: 3 }, { app: { kind: 'app', appId: 'a' }, at: 2 }]);
    for (let i: number = 0; i < 20; i += 1) recents = withOpened(recents, { kind: 'app', appId: `x${i}` }, 10 + i);
    expect(recents).toHaveLength(MAX_RECENTS);
  });

  it('is one list of apps and files, newest first', () => {
    const file = (name: string, openedAt: number): RecentFile => ({ target: { kind: 'server' }, path: `/${name}`, name, peerName: null, app: 'docs', openedAt });
    const merged: ReturnType<typeof mergeRecents> = mergeRecents([{ app: { kind: 'app', appId: 'a' }, at: 20 }, { app: { kind: 'files' }, at: 5 }], [file('Plan.cdoc', 30), file('Rota.csv', 10)]);
    expect(merged.map((r) => (r.kind === 'app' ? r.recent.app.kind : r.file.name))).toEqual(['Plan.cdoc', 'app', 'Rota.csv', 'files']);
  });

  it('keeps the style an account chose, for all its spaces, beside its desktops and not instead of them', async () => {
    const device: DeskStore = store();
    expect(await device.styleOf(7n).load()).toEqual({ style: null, themes: [] });
    await one(device, 7n, 'n1').save(MEMORY);
    await device.styleOf(7n).save({ id: 'ledge', plain: true });
    await one(device, 7n, 'n2').save(MEMORY);
    expect((await device.styleOf(7n).load()).style).toEqual({ id: 'ledge', plain: true });
    expect(await one(device, 7n, 'n1').load()).toEqual(MEMORY);
    expect((await device.styleOf(8n).load()).style).toBeNull();
    await device.forgetNodes(['n1']);
    expect((await device.styleOf(7n).load()).style).toEqual({ id: 'ledge', plain: true });
  });

  it('reads a record from before there were several desktops: every one is there, and no strip yet', async () => {
    const { strip: _none, ...before } = keptDeskRecord({ nodes: [{ node: 'n1', memory: MEMORY, at: 1 }], style: null, themes: [], strip: EMPTY_STRIP }) as Record<string, unknown>;
    const kept: Awaited<ReturnType<DesksPort['load']>> = await store(new Map<string, unknown>([['desk:7', before]])).desksOf(7n).load();
    expect(kept.strip).toEqual(EMPTY_STRIP);
    expect(kept.on.get('n1')).toEqual(MEMORY);
  });

  it('keeps the strip, and takes a deleted place out of it', async () => {
    const device: DeskStore = store();
    const strip: Strip = added(openedFrom(EMPTY_STRIP, { id: 'n1', name: 'One' }), 'right', false).strip;
    await device.desksOf(7n).save({ strip, on: new Map([['n1', MEMORY]]), dropped: [] });
    expect((await device.desksOf(7n).load()).strip).toEqual(strip);
    await device.forgetNodes(['n1']);
    expect((await device.desksOf(7n).load()).strip).toMatchObject({ desks: [{ id: 'private:1' }], current: 'private:1' });
  });
});
