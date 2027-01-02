import { describe, expect, it } from 'vitest';
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import type { HostWork, Work } from '@/lib/citadel-apps/host/work-ledger';
import { detailsOf } from '../details';
import { ALL_HERE, barWords, hostsOf, notesOf, othersOf, resultOf, sharesOf, totalsOf, unitWords, type HostLine, type Hosts } from '../hosts';
import { footOf, tilesOf, type World } from '../pages';
import { listed, rowsOf, type Running, type TaskRow } from '../rows';
import { stoppable, stopWords, taskMenus, type RowActs } from '../menus';
import { FIRST_VIEW, keyed, standing, viewReducer, type ViewState } from '../view-state';
import { helpersOf, nowWords, placed, type Helper } from '../work-map';

const AT: number = new Date(2027, 0, 1, 9, 42).getTime();
const host = (username: string | null, over: Partial<HostWork> = {}): HostWork => ({ key: username === null ? 'server' : `member:${username}`, username, running: 0, stopping: 0, done: 0, checked: 0, wrong: 0, lost: 0, taken: 0, sent: 0, received: 0, busyMs: 0, awayForMs: null, ...over });
const taking = (work: Work | null, over: Partial<AppUse> = {}): AppUse => ({ installId: 'i', memory: 1, busyMs: 34_000, cpu: 1, silentMs: 0, work, handsOut: true, ...over });
const names = (username: string): string | null => (username === 'jamila' ? 'Jamila Aziz' : null);
const where = (work: Work | null, over: Partial<AppUse> = {}): Hosts => hostsOf(new Map([['a', taking(work, over)]]), 'a', names, AT);
const FARM: Work = { waiting: 15, here: 2, hosts: [
  host(null, { running: 3, done: 11, sent: 300, received: 30, busyMs: 15_000 }), host('hidden', { running: 1, done: 5, checked: 3, busyMs: 9_000 }),
  host('jamila', { running: 4, done: 14, checked: 14, sent: 100, received: 10, busyMs: 27_000 }), host('alsohidden', { running: 3, done: 8, checked: 8, busyMs: 15_000 }),
] };
const lineOf = (over: Partial<HostWork>): HostLine => othersOf(where({ waiting: 0, here: 0, hosts: [host('jamila', over)] }))[0];
const run = (key: string): Running => ({ key, app: `App ${key}`, open: '', elsewhere: null, openedAt: AT, suspends: true });
const rowsWith = (hosts: ReadonlyMap<string, Hosts>): readonly TaskRow[] => rowsOf({ place: '', running: [...hosts.keys()].map(run), suspended: [], readings: new Map(), silent: new Map(), hosts });

describe('where the work of an app is done', () => {
  it('is this computer first, then people, volunteers and the workspace’s server, and comes to 100', () => {
    const hosts: Hosts = where(FARM);
    if (hosts.kind !== 'known') throw new Error(hosts.kind);
    expect(hosts.lines.map((h) => `${h.name} ${h.share}`)).toEqual(['This computer 34', 'Jamila Aziz 27', 'A volunteer 9', 'A volunteer 15', 'Workspace server 15']);
    expect(hosts.lines.map((h) => h.aside)).toEqual(['', 'a person’s computer', 'name not shown to you', 'name not shown to you', 'the workspace’s server']);
    expect(totalsOf(hosts.lines)).toMatchObject({ share: 100, running: 11, done: 38, sent: 400, ms: 100_000 });
    expect(barWords(hosts)).toEqual({ lead: '34 %', rest: 'here · 4 others' });
  });
  it('never has the username of somebody the viewer cannot see in what is shown of them', () => {
    const shown: string = JSON.stringify(othersOf(where(FARM)).map(({ name, aside }: HostLine) => [name, aside]));
    expect(shown).not.toContain('hidden');
  });
  it('is all here for one that reaches no other computer, and not reported for one that can and does not say', () => {
    expect(barWords(where(null, { handsOut: false }))).toEqual({ lead: '', rest: 'All here' });
    expect(barWords(where(null))).toEqual({ lead: '', rest: 'Not reported' });
    expect(barWords(ALL_HERE).rest).toBe('All here');
    expect(barWords({ kind: 'none' }).rest).toBe('–');
    expect([hostsOf(null, 'a', names, AT).kind, hostsOf(new Map() as AppUses, 'a', names, AT).kind, where(FARM, { busyMs: null }).kind]).toEqual(['waiting', 'unreported', 'waiting']);
  });
  it('has whole shares that come to 100 however they fall', () => {
    expect(sharesOf([1, 1, 1])).toEqual([34, 33, 33]);
    expect(sharesOf([0, 0])).toEqual([100, 0]);
    expect(sharesOf([1, 999, 999]).reduce((a, b) => a + b, 0)).toBe(100);
  });
});

describe('what became of the work on one computer', () => {
  it('is one of four', () => {
    expect([{ done: 2 }, { done: 5, checked: 3 }, { done: 8, checked: 8 }, { done: 5, checked: 5, lost: 1, awayForMs: 60_000 }].map((over) => resultOf(lineOf(over))?.words)).toEqual(['Not checked', '3 of 5 checked', 'Checked, 8 of 8', expect.stringMatching(/^Went away .*9:41/)]);
    expect(resultOf(lineOf({ done: 2, checked: 2, wrong: 1 }))?.tone).toBe('part');
  });
  it('is counted in units: running, being stopped, stopped, or never answered', () => {
    expect([{ done: 2, running: 3 }, { done: 2, running: 3, stopping: 2 }, { done: 2, taken: 3 }, { done: 2, lost: 1, awayForMs: 1 }, { done: 2 }].map((over) => unitWords(lineOf(over)))).toEqual(['2 done · 3 running', '2 done · 2 stopping', '2 done · 3 stopped', '2 done · 1 not answered', '2 done · 0 running']);
  });
  it('is said in a line where somebody went away or was wrong', () => {
    expect(notesOf(where(FARM))).toEqual([]);
    expect(notesOf(where({ waiting: 0, here: 0, hosts: [host('x', { lost: 1, awayForMs: 60_000 }), host('jamila', { done: 1, checked: 1, wrong: 1 })] }))).toEqual([
      'Jamila Aziz gave 1 wrong answer. It was found and done again here.', expect.stringMatching(/^A volunteer went away at .*9:41.*\. The unit it did not answer is done by another computer or here\.$/)]);
  });
});

describe('the Work page', () => {
  const TWO: readonly TaskRow[] = rowsWith(new Map<string, Hosts>([['a', where(FARM)], ['b', where({ waiting: 0, here: 0, hosts: [host('jamila', { running: 1, done: 1, awayForMs: null }), host(null, { done: 6, lost: 1, awayForMs: 1000 })] })], ['c', where(null)], ['d', where(null, { handsOut: false })]]));
  it('lists the apps that hand work out, the one with most running first', () => {
    expect(listed(TWO, { page: 'work', filter: 'all', find: '', sort: { by: 'urun', dir: -1 } }).map((r) => r.id)).toEqual(['a', 'b']);
    expect(listed(TWO, { page: 'mem', filter: 'running', find: '', sort: { by: 'host', dir: -1 } }).map((r) => r.id)).toEqual(['desktop', 'a', 'b', 'd', 'c']);
  });
  it('has every computer once, whoever it works for', () => {
    const helpers: readonly Helper[] = helpersOf(TWO);
    expect(helpers.map((h) => `${h.name} ${nowWords(h)} ${h.done}/${h.apps}`)).toEqual(['Jamila Aziz 5 units 15/2', 'A volunteer 1 unit 5/1', 'A volunteer 3 units 8/1', 'Workspace server 3 units 17/2']);
    const world: World = { machine: { kind: 'asking' }, storage: { kind: 'waiting' }, net: null, history: [], rows: TWO };
    expect(tilesOf(world).at(-1)).toMatchObject({ id: 'work', words: '12 out', scale: '4 helpers' });
    expect(footOf('work', world)).toMatchObject({ about: '4 computers, 12 units out', graph: { kind: 'map' } });
    expect(footOf('work', world).facts[0].rows.map((f) => `${f.label} ${f.words}`)).toContain('Apps that do not say 1');
    expect(footOf('work', { ...world, rows: rowsWith(new Map([['d', ALL_HERE]])) }).graph).toMatchObject({ head: 'No computer is helping right now' });
  });
  it('places as many on the map as fit, each in a place of its own, the ones that do most first', () => {
    const many: readonly Helper[] = Array.from({ length: 11 }, (_: unknown, i: number): Helper => ({ key: String(i), kind: 'volunteer', name: 'A volunteer', running: i, done: 0, apps: 1, awayAt: null }));
    const { on, more } = placed(many);
    expect([on.length, more, on[0].helper.running]).toEqual([8, 3, 10]);
    expect(new Set(on.map((p) => `${p.spot.x} ${p.spot.y}`)).size).toBe(8);
    expect(on[0].thick).toBeLessThanOrEqual(9);
  });
});

describe('a person', () => {
  const [, farm, still]: readonly TaskRow[] = rowsWith(new Map<string, Hosts>([['a', where({ ...FARM, hosts: [...FARM.hosts, host('asked', { running: 2, stopping: 2 })] })], ['b', where(null)]]));
  it('opens and closes the computers of a row by keys, where there are others', () => {
    const on: ViewState = { ...FIRST_VIEW, selected: 'a' };
    expect(keyed('ArrowRight', on, [farm, still])).toEqual({ kind: 'hosts', id: 'a' });
    expect(keyed('ArrowRight', { ...FIRST_VIEW, selected: 'b' }, [farm, still])).toBeNull();
    expect(keyed('ArrowLeft', on, [farm, still])).toBeNull();
    expect(keyed('ArrowLeft', viewReducer(on, { kind: 'hosts', id: 'a' }), [farm, still])).toEqual({ kind: 'hosts', id: null });
    expect(viewReducer({ ...on, opened: 'a' }, { kind: 'page', to: 'work' }).opened).toBeNull();
    expect(standing({ ...on, opened: 'b' }, [farm, still]).opened).toBeNull();
  });
  it('stops what runs on one computer, or on all of them, and not what is being stopped', () => {
    const stopped: (readonly string[])[] = [];
    const acts: RowActs = { suspend: (): void => undefined, resume: (): void => undefined, close: (): void => undefined, show: (): void => undefined, stopWork: (_: TaskRow, hosts: readonly string[]): void => { stopped.push(hosts); } };
    const work = (chosen: TaskRow): { label: string; off: string | null; run: () => void }[] => taskMenus({ state: FIRST_VIEW, asked: [], chosen, act: (): void => undefined, acts })[2].rows.flatMap((r) => (r.kind === 'row' ? [r] : []));
    expect(stoppable(farm).map(stopWords)).toEqual(['Stop 4 on Jamila Aziz', 'Stop 1 on A volunteer', 'Stop 3 on A volunteer', 'Stop 3 on Workspace server']);
    work(farm).at(-1)?.run();
    work(farm)[1].run();
    expect(stopped).toEqual([['member:jamila', 'member:hidden', 'member:alsohidden', 'server'], ['member:jamila']]);
    expect(work(farm).at(-1)?.label).toBe('Stop all 11 units of this app');
    expect(work(still).at(-1)?.off).toBe('No other computer works for it now');
  });
  it('reads in the details what is the app’s own word', () => {
    expect(detailsOf(farm)[1].rows[0]).toMatchObject({ words: '38 done · 13 running · 15 waiting', source: 'The app’s own report' });
    expect(detailsOf(still)[1].rows[0]).toMatchObject({ words: 'Not reported', measured: false });
  });
});
