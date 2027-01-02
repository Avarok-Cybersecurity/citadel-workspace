/**
 * The start bar an account chose is a record of its own on the device, beside the desktops': a
 * build from before there were bars rewrites the desktops' record in its own shape and cannot
 * lose the bar; a person who chose a look keeps it and gets the first bar; a bar from a newer
 * build is kept as it was; and one account's bar is not another's. The store runs here over a
 * Map and locks that run in turn: nothing of a browser.
 */
import { describe, expect, it } from 'vitest';
import { barOf } from '../bars/kept-bar';
import { FIRST_BAR } from '../bars/bar-spec';
import { deskStore, type DeskStore } from '../desk-store';
import { FIRST_LOOK } from '../looks/look-spec';

const KEY = (a: bigint): string => `k${a.toString()}`;
const BAR_KEY = (a: bigint): string => `k${a.toString()}#start-bar`;
function store(records: Map<string, unknown>): DeskStore {
  return deskStore({
    records: { keyOf: KEY, barKeyOf: BAR_KEY, keys: (): Promise<string[]> => Promise.resolve([...records.keys()].filter((k: string): boolean => !k.endsWith('#start-bar'))), get: (k: string): Promise<unknown> => Promise.resolve(structuredClone(records.get(k))), put: (k: string, v: unknown): Promise<void> => { records.set(k, structuredClone(v)); return Promise.resolve(); } },
    locks: { run: <T,>(_name: string, work: () => Promise<T>): Promise<T> => work() },
    now: (): number => 1, report: (error: unknown): void => { throw error; },
  });
}

describe('the start bar kept for an account', () => {
  it('is not in the desktops\' record, and choosing one leaves that record as it was', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).styleOf(7n).save({ id: 'altitude', plain: true });
    const before: unknown = structuredClone(records.get(KEY(7n)));
    await store(records).barOf(7n).save('baseline');
    expect(records.get(KEY(7n))).toEqual(before);
    expect(JSON.stringify(before)).not.toContain('baseline');
    expect(await store(records).barOf(7n).load()).toBe('baseline');
  });
  it('outlives an older build writing the desktops\' record back whole', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).styleOf(7n).save({ id: 'classic', plain: false });
    // A build from before there were bars reads the desktops' record, and later writes all of it back: what it read, changed.
    const read: unknown = structuredClone(records.get(KEY(7n)));
    await store(records).barOf(7n).save('baseline');
    records.set(KEY(7n), read);
    expect(await store(records).barOf(7n).load()).toBe('baseline');
    await store(records).styleOf(7n).save({ id: 'ledge', plain: false });
    expect(await store(records).barOf(7n).load()).toBe('baseline');
  });
  it('a person who chose a look and never a bar keeps the look and gets the first bar', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).styleOf(7n).save({ id: 'classic', plain: false });
    expect((await store(records).styleOf(7n).load()).style).toEqual({ id: 'classic', plain: false });
    expect(barOf(await store(records).barOf(7n).load())).toBe(FIRST_BAR);
    expect(records.has(BAR_KEY(7n))).toBe(false);
  });
  it('a person who never chose either gets the first look and the first bar, and nothing is written for them', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    expect((await store(records).styleOf(7n).load()).style).toBeNull();
    expect([FIRST_LOOK, barOf(await store(records).barOf(7n).load())]).toEqual(['ledge', 'baseline']);
    expect(records.has(BAR_KEY(7n))).toBe(false);
  });
  it('a bar a newer build kept is read as it was kept, and is only replaced by a choice', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>([[BAR_KEY(7n), { store_version: 2, bar: 'comet', later: true }]]);
    expect(await store(records).barOf(7n).load()).toBe('comet');
    expect(records.get(BAR_KEY(7n))).toEqual({ store_version: 2, bar: 'comet', later: true });
    await store(records).barOf(7n).save('baseline');
    expect(await store(records).barOf(7n).load()).toBe('baseline');
  });
  it('is each account\'s own, and a signed-out page keeps none', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).barOf(7n).save('baseline');
    expect(await store(records).barOf(8n).load()).toBeNull();
    expect((): unknown => store(records).barOf(0n)).toThrow(/signed-in account/);
  });
  it('is not taken for a desktop when spaces are forgotten', async () => {
    const records: Map<string, unknown> = new Map<string, unknown>();
    await store(records).barOf(7n).save('baseline');
    await store(records).styleOf(7n).save({ id: 'ledge', plain: false });
    await store(records).forgetNodes(['room']);
    expect(await store(records).barOf(7n).load()).toBe('baseline');
  });
});
