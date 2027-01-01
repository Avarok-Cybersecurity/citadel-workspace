/**
 * `window.people` through the whole page path: a mounted app asks who is in its window, and is told
 * when somebody comes or goes, from the window's own list. It learns a name, person or bot, and an
 * id of its own for them, and only when its install holds the permission and it is in a window.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Capability } from 'citadel-workspace-client-ts';
import type { PeopleStore, WindowPerson } from '@/lib/desktop/people/window-people';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { appModule, callGroup, type AppModuleOptions } from '../../host/__tests__/app-fixtures';
import { sha256Hex } from '../../host/__tests__/fake-verifier';
import { until } from '../../host/__tests__/in-process';
import { decodeCbor, encodeCbor, type Decoded } from '../../host/cbor';
import type { PortAnswer, WindowPeoplePort } from '../../host/ports';
import type { ToWorker } from '../../host/worker-protocol';
import { PEOPLE_MAX, PEOPLE_MAX_NAME_CHARS } from '../../sdk/generated/AbiConstants';
import type { PeopleHere } from '../../sdk/generated/PeopleHere';
import { windowPeoplePort } from '../window-people-port';
import { FakeRuntimeKernel, hostOf, release, rig, slotsOf, tabOf, type Rig } from './runtime-rig';
import { cap } from '@/test/app-manifests';

const ADA: WindowPerson = { cid: 8128128128128128n, username: 'ada.l', name: 'Ada Lovelace', kind: 'person', since: 1 };
const ROTA: WindowPerson = { cid: 77n, username: 'rota', name: 'Rota', kind: 'bot', since: 2 };
const NEW: WindowPerson = { cid: 4242424242n, username: null, name: 'User 4242', kind: 'person', since: 3 };
const hash = async (b: Uint8Array): Promise<string> => sha256Hex(b);
const storeOf = (...people: WindowPerson[]): ValueStore<readonly WindowPerson[]> => createValueStore<readonly WindowPerson[]>('people', people);
const asked = async (port: WindowPeoplePort): Promise<PeopleHere> => { const answer: PortAnswer<PeopleHere> = await port.WindowPeople({}); if (!('ok' in answer)) throw new Error('refused'); return answer.ok; };

describe('what an app is told', () => {
  it('is an id, a name and what they are; no number, no username, not since when', async () => {
    const { people } = await asked(windowPeoplePort(storeOf(ADA, ROTA, NEW), 'inst-1', hash));
    expect(people.map((p) => [p.name, p.kind])).toEqual([['Ada Lovelace', 'person'], ['Rota', 'bot'], ['Someone', 'person']]);
    for (const p of people) { expect(Object.keys(p).sort()).toEqual(['id', 'kind', 'name']); expect(p.id).toMatch(/^[0-9a-f]{32}$/); }
    const text: string = JSON.stringify(people);
    for (const word of ['8128', '4242', 'ada.l']) expect(text).not.toContain(word);
  });
  it('is the same id for a person each time in one app, and another in another app', async () => {
    const ids = async (install: string): Promise<string[]> => (await asked(windowPeoplePort(storeOf(ADA, ROTA), install, hash))).people.map((p) => p.id);
    expect(await ids('inst-1')).toEqual(await ids('inst-1'));
    expect(new Set([...(await ids('inst-1')), ...(await ids('inst-2'))]).size).toBe(4);
  });
  it('is bounded, however many and however named', async () => {
    const crowd: WindowPerson[] = Array.from({ length: 260 }, (_, i: number): WindowPerson => ({ ...ADA, cid: BigInt(i + 1), name: 'n'.repeat(4_000) }));
    const { people } = await asked(windowPeoplePort(storeOf(...crowd), 'inst-1', hash));
    expect(people).toHaveLength(PEOPLE_MAX);
    expect(people[0].name).toHaveLength(PEOPLE_MAX_NAME_CHARS);
  });
  it('is only the newest when several changes overlap', async () => {
    const store: ValueStore<readonly WindowPerson[]> = storeOf();
    const waiting: ((hex: string) => void)[] = [];
    const port: WindowPeoplePort = windowPeoplePort(store, 'i', () => new Promise<string>((done) => { waiting.push(done); }));
    const told: string[][] = [];
    port.onChange((now) => told.push(now.people.map((p) => p.name)), (e) => { throw e; });
    store.set([ADA]); store.set([ROTA]);
    waiting[1]('b'.repeat(64)); await Promise.resolve();
    waiting[0]('a'.repeat(64));
    await new Promise((r) => setTimeout(r, 0));
    expect(told).toEqual([['Rota']]);
  });
});

let rigs: Rig[] = [];
afterEach((): void => { rigs.forEach((r: Rig) => r.close()); rigs = []; document.body.innerHTML = ''; });
const ARGS: Uint8Array = encodeCbor({});
/** app_init asks who is here once. */
function asksAtInit(): Uint8Array {
  const base: AppModuleOptions = { groups: ['window'] };
  return appModule({ ...base, init: [...callGroup(base, 'window', 1, 1024, ARGS.byteLength), 0x41, 0x00], data: [{ offset: 1024, bytes: ARGS }] });
}
const events = (r: Rig): unknown[] => r.sent.flatMap((m: ToWorker): unknown[] => { if (m.kind !== 'event') return []; const d: Decoded = decodeCbor(m.event); return d.ok && typeof d.value === 'object' && d.value !== null && 'people' in d.value ? [d.value.people] : []; });
const replies = (r: Rig): unknown[] => r.sent.flatMap((m: ToWorker): unknown[] => (m.kind === 'port_reply' ? [m.answer] : []));
function mounted(granted: Capability[], people: PeopleStore | null): { r: Rig; host: HTMLDivElement } {
  const kernel: FakeRuntimeKernel = new FakeRuntimeKernel(release(asksAtInit(), granted, { surfaces: ['desktop_window'], capabilities: [cap('canvas'), cap('window.people')] }));
  const r: Rig = rig(kernel);
  rigs.push(r);
  const host: HTMLDivElement = hostOf(320);
  r.runtime.mountPane(slotsOf(host), { ...tabOf(kernel.rel), placed: 'window', people });
  return { r, host };
}

describe('a running app', () => {
  it('asks once and is told of each change after', async () => {
    const store: ValueStore<readonly WindowPerson[]> = storeOf(ADA);
    const { r, host } = mounted(['window.people'], store);
    await until(() => host.dataset.appState === 'running' && replies(r).length === 1, 4000);
    expect(replies(r)).toMatchObject([{ ok: { people: [{ name: 'Ada Lovelace', kind: 'person' }] } }]);
    store.set([ADA, ROTA]);
    await until(() => events(r).length === 1, 4000);
    store.set([]);
    await until(() => events(r).length === 2, 4000);
    expect(events(r)).toMatchObject([{ people: [{ name: 'Ada Lovelace' }, { name: 'Rota', kind: 'bot' }] }, { people: [] }]);
  });
  it('is told nothing without the permission, though the window knows', async () => {
    const store: ValueStore<readonly WindowPerson[]> = storeOf(ADA);
    const { r, host } = mounted([], store);
    await until(() => host.dataset.appState === 'running', 4000);
    store.set([ADA, ROTA]);
    await new Promise((done) => setTimeout(done, 50));
    expect(replies(r).filter((v) => typeof v === 'object' && v !== null && 'ok' in v)).toEqual([]);
    expect(events(r)).toEqual([]);
  });
  it('is refused in a place that is no window', async () => {
    const { r, host } = mounted(['window.people'], null);
    await until(() => host.dataset.appState === 'running' && replies(r).length === 1, 4000);
    expect(replies(r)).toEqual([{ refused: { unavailable: 'people' } }]);
  });
});
