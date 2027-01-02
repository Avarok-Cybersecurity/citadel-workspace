import { describe, expect, it } from 'vitest';
import { laidOut, roomOf, stacks, type Laid } from '../columns';
import { is, UNMEASURED } from '../figure';
import { counted, listed, rowsOf, sortFor, type Running, type TaskRow } from '../rows';

const run = (key: string, app: string, open: string = ''): Running => ({ key, app, open, elsewhere: null, openedAt: 1, suspends: true });
const ROWS: readonly TaskRow[] = rowsOf({
  place: 'Technology', running: [run('a', 'Notepad', 'Budget notes'), run('b', 'Render farm'), run('c', 'Docs', 'Q1 plan'), run('d', 'Polls')],
  suspended: [{ id: 'x', app: 'Clock', open: 'Timer', holds: '', at: 5, kept: 4096, again: 'resume' }, { id: 'y', app: 'Docs', open: 'Offer', holds: '', at: 9, kept: 4096, again: 'resume' }],
  readings: new Map([['a', { mem: is(6) }], ['b', { mem: is(96) }], ['c', { mem: is(38) }], ['d', { mem: UNMEASURED }]]), silent: new Map(), hosts: new Map(),
});
const ids = (rows: readonly TaskRow[]): string => rows.map((r) => r.id).join(' ');

describe('the list', () => {
  it('has the largest first, the desktop on top, the suspended at the end, and a figure that is not known after every one that is', () => {
    expect(ids(listed(ROWS, { page: 'mem', filter: 'all', find: '', sort: sortFor('mem', null) }))).toBe('desktop b c a d suspended:x suspended:y');
    expect(ids(listed(ROWS, { page: 'mem', filter: 'all', find: '', sort: { by: 'mem', dir: 1 } }))).toBe('desktop a c b d suspended:x suspended:y');
    expect(ids(listed(ROWS, { page: 'mem', filter: 'running', find: '', sort: { by: 'app', dir: 1 } }))).toBe('desktop c a d b');
  });
  it('is found in by app and by what is open in it, and counted whole', () => {
    expect(ids(listed(ROWS, { page: 'mem', filter: 'all', find: ' docs ', sort: sortFor('mem', null) }))).toBe('c suspended:y');
    expect(ids(listed(ROWS, { page: 'mem', filter: 'all', find: 'budget', sort: sortFor('mem', null) }))).toBe('a');
    expect(counted(ROWS)).toEqual({ all: 7, running: 5, suspended: 2 });
  });
});

describe('its columns', () => {
  const at = (width: number, more: Partial<Parameters<typeof laidOut>[0]> = {}): Laid => laidOut({ page: 'mem', chosen: new Map(), room: roomOf(width, false), width, details: false, ...more });
  it('are the page’s own, more of them where there is a lot of room, and one where there is little', () => {
    expect(at(1024).ids).toEqual(['mem', 'peak', 'kept', 'cpu']);
    expect(at(1900).ids).toEqual(['mem', 'peak', 'kept', 'cpu', 'cput', 'disk', 'up', 'dn', 'opened']);
    expect(at(430).ids).toEqual(['mem']);
    expect(at(430).hidden).toEqual(['peak', 'kept', 'cpu']);
  });
  it('stand under large icons that keep their words beside them only where those fit', () => {
    expect([stacks(1024, false), stacks(999, false), stacks(1280, true)]).toEqual([false, true, true]);
  });
  it('are also what a person chose, and never more than there is room for', () => {
    expect(at(1024, { chosen: new Map([['peak', false], ['opened', true]]) }).ids).toEqual(['mem', 'kept', 'cpu', 'opened']);
    const with_: Laid = at(760, { details: true });
    expect(with_.ids).toEqual(['mem']);
    expect(with_.hidden).toEqual(['peak', 'kept', 'cpu']);
    expect([with_.hostWords, with_.template]).toEqual([false, 'minmax(190px, 1fr) 104px 128px']);
  });
});
