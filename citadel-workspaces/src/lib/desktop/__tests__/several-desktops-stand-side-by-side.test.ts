import type { Area } from '../window-types';
/** Several desktops: their order, going from one to another, and a window taken along. Real rules, no doubles. */
import { describe, expect, it } from 'vitest';
import { desksReducer, drawnWindows, frontAt, memoryOn, type Desks, type DesksAction } from '../desks';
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
});
