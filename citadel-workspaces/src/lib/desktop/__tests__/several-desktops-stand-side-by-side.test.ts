import type { Area } from '../window-types';
/** Several desktops: their order, going from one to another, and a window taken along. Real rules, no doubles. */
import { describe, expect, it } from 'vitest';
import { desksReducer, drawnWindows, frontAt, memoryOn, type Desks, type DesksAction } from '../desks';
import { savedWords } from '../desk-things';
import { EMPTY_STRIP, MAX_STRIP, type StripDesk } from '../strip';
import type { DeskWindow } from '../window-types';

const AREA: Area = { w: 1200, h: 700 };
const run = (from: Desks, ...actions: DesksAction[]): Desks => actions.reduce((s: Desks, a: DesksAction): Desks => desksReducer(s, a, AREA), from);
const START: Desks = run({ strip: EMPTY_STRIP, on: new Map(), keys: new Map() }, { kind: 'opened-from', page: { id: 'ops', name: 'Operations' } });
const open = (desk: string): DesksAction => ({ kind: 'on', desk, action: { kind: 'open', app: { kind: 'files' }, reuse: false }, at: 1 });
const order = (s: Desks): string[] => s.strip.desks.map((d: StripDesk): string => d.id);
const rects = (s: Desks, desk: string): DeskWindow['rect'][] => memoryOn(s, desk).desk.windows.map((w: DeskWindow) => w.rect);

describe('several desktops', () => {
  it('starts with the page\'s own, and makes one to the right or left of the current', () => {
    const right: Desks = run(START, { kind: 'new', side: 'right', temporary: false });
    expect(order(right)).toEqual(['ops', 'private:1']);
    expect(order(run(right, { kind: 'go', to: 'ops' }, { kind: 'new', side: 'left', temporary: false }))).toEqual(['private:2', 'ops', 'private:1']);
    expect(right.strip.desks[1]).toMatchObject({ place: null, base: 'ops' });
  });

  it('has one desktop per place: entering again goes to it', () => {
    const there: Desks = run(START, { kind: 'enter', place: { id: 'room', name: 'Room' } }, { kind: 'go', to: 'ops' }, { kind: 'enter', place: { id: 'room', name: 'Room' } });
    expect(order(there)).toEqual(['ops', 'room']);
    expect(there.strip.current).toBe('room');
  });

  it('takes a passing one away when it is left empty, and keeps it once something is on it', () => {
    const made: Desks = run(START, { kind: 'step', side: 'right', make: true });
    expect(made.strip.current).toBe('private:1');
    expect(order(run(made, { kind: 'step', side: 'left', make: false }, { kind: 'sweep' }))).toEqual(['ops']);
    expect(order(run(made, open('private:1'), { kind: 'step', side: 'left', make: false }, { kind: 'sweep' }))).toEqual(['ops', 'private:1']);
    expect(run(made, { kind: 'sweep' }).strip.current).toBe('private:1');
    expect(run(START, { kind: 'step', side: 'right', make: false })).toBe(START);
  });

  it('puts a window on another desktop as the same drawn thing, on one of them only', () => {
    const made: Desks = run(START, open('ops'), { kind: 'step', side: 'right', make: true });
    const key: string = drawnWindows(run(made, { kind: 'go', to: 'ops' }), new Set(['ops']))[0].key;
    const moved: Desks = run(made, { kind: 'carry', window: { desk: 'ops', id: 1 }, to: 'private:1', rect: { x: 200, y: 90, w: 640, h: 400 }, mode: 'normal' });
    expect(rects(moved, 'ops')).toEqual([]);
    expect(rects(moved, 'private:1')).toEqual([{ x: 200, y: 90, w: 640, h: 400 }]);
    expect(drawnWindows(moved, new Set(order(moved))).map((d) => d.key)).toEqual([key]);
    expect(frontAt(moved)).toEqual({ desk: 'private:1', id: 1 });
    expect(moved.strip.desks[1].temporary).toBe(false);
  });

  it('closes one and brings it back where it was, with what was on it', () => {
    const three: Desks = run(START, { kind: 'enter', place: { id: 'room', name: 'Room' } }, open('room'), { kind: 'new', side: 'right', temporary: false }, open('private:1'), { kind: 'go', to: 'room' });
    const closed: Desks = run(three, { kind: 'close', desk: 'room' });
    expect(order(closed)).toEqual(['ops', 'private:1']);
    expect(closed.strip.current).toBe('ops');
    const back: Desks = run(closed, { kind: 'reopen', desk: three.strip.desks[1], slot: 1 });
    expect(order(back)).toEqual(['ops', 'room', 'private:1']);
    expect(memoryOn(back, 'room').desk.windows).toHaveLength(1);
    expect(run(START, { kind: 'close', desk: 'ops' })).toBe(START);
  });

  it('opens where it was left from the same page, on its own desktop from another, and stops at its bound', () => {
    const away: Desks = run(START, { kind: 'new', side: 'right', temporary: false }, open('private:1'));
    expect(run(away, { kind: 'opened-from', page: { id: 'ops', name: 'Operations' } }).strip.current).toBe('private:1');
    expect(run(away, { kind: 'opened-from', page: { id: 'room', name: 'Room' } }).strip.current).toBe('room');
    let full: Desks = START;
    for (let i: number = 0; i < MAX_STRIP + 3; i += 1) full = run(full, { kind: 'new', side: 'right', temporary: false });
    expect(full.strip.desks).toHaveLength(MAX_STRIP);
    expect(run(full, { kind: 'opened-from', page: { id: 'room', name: 'Room' } }).strip).toMatchObject({ current: 'room', page: 'room' });
  });

  it('takes the file a window is open on along with it, and the folder the Files window is in', () => {
    const note = (file: string): DesksAction => ({ kind: 'on', desk: 'ops', action: { kind: 'open', app: { kind: 'app', appId: 'com.acme.pad', file }, reuse: true }, at: 1 });
    const folder: { storage: { kind: 'server' }; path: string } = { storage: { kind: 'server' }, path: '/Plans' };
    const made: Desks = run(START, note('/a.note'), open('ops'), { kind: 'remember', desk: 'ops', change: { folder } }, { kind: 'new', side: 'right', temporary: false }, { kind: 'go', to: 'ops' });
    const key: string = drawnWindows(made, new Set(['ops']))[0].key;
    const carry = (id: number): DesksAction => ({ kind: 'carry', window: { desk: 'ops', id }, to: 'private:1', rect: { x: 0, y: 0, w: 600, h: 400 }, mode: 'normal' });
    const moved: Desks = run(made, carry(1), carry(2));
    expect(drawnWindows(moved, new Set(['private:1']))[0]).toMatchObject({ key, win: { app: { kind: 'app', appId: 'com.acme.pad', file: '/a.note' } } });
    expect(memoryOn(moved, 'private:1').folder).toEqual(folder);
    // Opened again where it was: a window of its own there, and the one that went stays where it is.
    const again: Desks = run(moved, note('/a.note'));
    expect([memoryOn(again, 'ops').desk.windows.length, memoryOn(again, 'private:1').desk.windows.length]).toEqual([1, 2]);
  });

  it('follows a file that is called something else on every desktop that shows it, closed ones too', () => {
    const on = (desk: string, action: Extract<DesksAction, { kind: 'on' }>['action']): DesksAction => ({ kind: 'on', desk, action, at: 1 });
    const shown: Desks = run(START, { kind: 'remember', desk: 'ops', change: { home: '/Desktop/Operations' } }, on('ops', { kind: 'card', key: 'file:a.note', appId: 'com.acme.pad' }),
      { kind: 'enter', place: { id: 'room', name: 'Room' } }, on('room', { kind: 'open', app: { kind: 'app', appId: 'com.acme.pad', file: '/Desktop/Operations/a.note' }, reuse: true }),
      { kind: 'new', side: 'right', temporary: false }, on('private:1', { kind: 'card', key: 'at:/Desktop/Operations/a.note', appId: 'com.acme.pad' }), { kind: 'close', desk: 'private:1' });
    const after: Desks = run(shown, on('room', { kind: 'file-moved', from: '/Desktop/Operations/a.note', to: '/Desktop/Operations/b.note', home: null }));
    expect(memoryOn(after, 'ops').desk.cards?.map((c) => c.key)).toEqual(['file:b.note']);
    expect(memoryOn(after, 'room').desk.windows[0].app).toMatchObject({ file: '/Desktop/Operations/b.note' });
    expect(memoryOn(after, 'private:1').desk.cards?.map((c) => c.key)).toEqual(['at:/Desktop/Operations/b.note']);
    expect(run(after, on('ops', { kind: 'file-moved', from: '/Desktop/Operations/a.note', to: '/c.note', home: '/Desktop/Operations' }))).toBe(after);
  });

  it('keeps a passing desktop a card, a file or a background was put on, and brings a closed one back with its card', () => {
    const made: Desks = run(START, { kind: 'step', side: 'right', make: true });
    const left = (with_: DesksAction): string[] => order(run(made, with_, { kind: 'go', to: 'ops' }, { kind: 'sweep' }));
    const card: DesksAction = { kind: 'on', desk: 'private:1', action: { kind: 'card', key: 'file:a.note', appId: 'com.acme.pad' }, at: 1 };
    expect(left(card)).toEqual(['ops', 'private:1']);
    expect(left({ kind: 'remember', desk: 'private:1', change: { home: '/Desktop/Desktop 1' } })).toEqual(['ops', 'private:1']);
    expect(left({ kind: 'on', desk: 'private:1', action: { kind: 'background', to: { id: 'dawn', calm: false } }, at: 1 })).toEqual(['ops', 'private:1']);
    expect(left({ kind: 'remember', desk: 'private:1', change: { folder: null } })).toEqual(['ops']);
    const with1: Desks = run(made, card);
    const back: Desks = run(with1, { kind: 'close', desk: 'private:1' }, { kind: 'reopen', desk: with1.strip.desks[1], slot: 1 }, { kind: 'go', to: 'private:1' });
    expect(memoryOn(back, 'private:1').desk.cards).toEqual([{ id: 1, key: 'file:a.note', appId: 'com.acme.pad', size: { c: 3, r: 2 } }]);
    expect(savedWords(memoryOn(back, 'private:1').desk)).toBe('Its widget is saved.');
    expect(savedWords(memoryOn(run(back, open('private:1'), open('private:1')), 'private:1').desk)).toBe('Its 2 windows and 1 widget are saved.');
  });
});
