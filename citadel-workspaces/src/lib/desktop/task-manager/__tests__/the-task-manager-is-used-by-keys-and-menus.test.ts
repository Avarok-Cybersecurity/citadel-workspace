import { describe, expect, it, vi } from 'vitest';
import { doneBy, type OwnMenu } from '../../bar/own-menus';
import { rowsOf, type TaskRow } from '../rows';
import { NO_GPU } from '../figure';
import { detailsOf } from '../details';
import { offFor, taskMenus, type RowActs } from '../menus';
import { FIRST_VIEW, keyed, standing, viewReducer, type ViewDo, type Keyed, type ViewState } from '../view-state';

const ROWS: readonly TaskRow[] = rowsOf({ place: 'Here', running: [{ key: 'a', app: 'Notepad', open: 'List', elsewhere: null, openedAt: 1, suspends: true }], suspended: [{ id: 'x', app: 'Clock', open: 'Timer', holds: 'Paused at 12:40', at: 5, kept: 4096, again: 'resume' }], readings: new Map(), silent: new Map(), hosts: new Map() });
const [desktop, notepad, clock]: readonly TaskRow[] = ROWS;
const press = (s: ViewState, ...keys: readonly string[]): ViewState => keys.reduce((now: ViewState, key: string): ViewState => { const d: Keyed | null = keyed(key, now, ROWS); return d === null || d.kind === 'to-search' ? now : viewReducer(now, d); }, s);

describe('the keys', () => {
  it('go through the rows and stop at either end', () => {
    expect(press(FIRST_VIEW, 'ArrowDown').selected).toBe(desktop.id);
    expect(press(FIRST_VIEW, 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown').selected).toBe(clock.id);
    expect(press(FIRST_VIEW, 'ArrowUp').selected).toBe(clock.id);
    expect(press(FIRST_VIEW, 'End', 'Home').selected).toBe(desktop.id);
  });
  it('open a row’s details and close them, and ask before a suspended app is thrown away', () => {
    expect(press(FIRST_VIEW, 'ArrowDown', 'Enter').details).toBe(desktop.id);
    expect(press(FIRST_VIEW, 'ArrowDown', 'Enter', 'Enter').details).toBeNull();
    expect(press(FIRST_VIEW, 'End', 'Delete').asking).toBe(clock.id);
    expect(press(FIRST_VIEW, 'End', 'Delete', 'Escape').asking).toBeNull();
    expect(press(FIRST_VIEW, 'Home', 'Delete').asking).toBeNull();
  });
  it('go to a page, and to the search', () => {
    expect(press(FIRST_VIEW, '4').page).toBe('net');
    expect(keyed('7', FIRST_VIEW, ROWS)).toBeNull();
    expect(keyed('/', FIRST_VIEW, ROWS)).toEqual({ kind: 'to-search' });
  });
});

describe('the view', () => {
  it('turns the order round on the same column, and starts a page in its own', () => {
    const turned: ViewState = viewReducer(FIRST_VIEW, { kind: 'sort', by: 'mem' });
    expect(turned.sort).toEqual({ by: 'mem', dir: 1 });
    expect(viewReducer(turned, { kind: 'sort', by: 'app' }).sort).toEqual({ by: 'app', dir: 1 });
    expect(viewReducer(turned, { kind: 'page', to: 'cpu' }).sort).toBeNull();
  });
  it('lets go of a row that is not there any more', () => {
    const on: ViewState = { ...FIRST_VIEW, selected: 'a', details: 'a', asking: 'suspended:x' };
    expect(standing(on, [desktop])).toMatchObject({ selected: null, details: null, asking: null });
    expect(standing(on, ROWS)).toEqual(on);
  });
});

describe('the menus', () => {
  const acts: RowActs = { suspend: vi.fn(), resume: vi.fn(), close: vi.fn(), show: vi.fn(), stopWork: vi.fn() };
  const said: ViewDo[] = [];
  const menusOn = (chosen: TaskRow | null): readonly OwnMenu[] => taskMenus({ state: FIRST_VIEW, asked: ['mem', 'peak'], chosen, act: (d) => said.push(d), acts });
  it('do with the row chosen what can be done with it, and nothing else', () => {
    doneBy(menusOn(notepad), 'app', 'suspend')?.();
    expect(acts.suspend).toHaveBeenCalledWith(notepad);
    expect(doneBy(menusOn(notepad), 'app', 'resume')).toBeNull();
    expect(doneBy(menusOn(desktop), 'app', 'close-it')).toBeNull();
    expect(doneBy(menusOn(null), 'app', 'details')).toBeNull();
    doneBy(menusOn(clock), 'app', 'throw')?.();
    expect(said.at(-1)).toEqual({ kind: 'ask', id: clock.id });
    expect(offFor(null, 'close')).toBe('Choose a row first');
  });
  it('turn a column off that is on, and on that is off', () => {
    doneBy(menusOn(null), 'view', 'column-peak')?.();
    doneBy(menusOn(null), 'view', 'column-disk')?.();
    expect(said.slice(-2)).toEqual([{ kind: 'column', id: 'peak', on: false }, { kind: 'column', id: 'disk', on: true }]);
  });
  it('never take Enter or Delete from a control: what is pressed is a key of the window, not of its menu', () => {
    const caps: readonly string[] = menusOn(clock).flatMap((m) => m.rows).flatMap((r) => (r.kind === 'row' ? r.keys : []));
    expect(caps).not.toContain('Enter');
    expect(caps).not.toContain('Delete');
  });
});

describe('the details', () => {
  it('say where each figure comes from, and why one is missing', () => {
    const [here] = detailsOf(notepad);
    expect(here.rows.find((r) => r.label === 'GPU')).toMatchObject({ words: 'Not measured', measured: false, source: NO_GPU });
    expect(detailsOf(clock)[0].rows.map((r) => r.words)).toContain('Paused at 12:40');
  });
});
