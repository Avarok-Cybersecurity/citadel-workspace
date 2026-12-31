/**
 * The desktop's one document holds where its icons stand and what is behind them. It is changed
 * by actions alone, stays bounded, is kept and read back, and one written before it had either
 * reads as it always did.
 */
import { describe, expect, it } from 'vitest';
import { keptDeskRecord, readDeskRecord } from '../desk-codec';
import { EMPTY_RECORD, memoryOf, withMemory, type DeskMemory } from '../desk-memory';
import { MAX_ICON_PLACES } from '../icon-places';
import { deskReducer } from '../window-reducer';
import { EMPTY_DESK, type Area, type DeskState, type IconPlace } from '../window-types';

const AREA: Area = { w: 1200, h: 700 };
const place = (key: string, c: number, r: number): IconPlace => ({ key, cell: { c, r } });
const memory = (desk: DeskState): DeskMemory => ({ desk, recents: [], folder: null, home: null });

describe('a desktop\'s icons and background', () => {
  it('are changed by an action each, the icon moved last first', () => {
    const one: DeskState = deskReducer(EMPTY_DESK, { kind: 'place-icons', places: [place('a', 1, 1), place('b', 2, 1)] }, AREA);
    const two: DeskState = deskReducer(one, { kind: 'place-icons', places: [place('b', 5, 5)] }, AREA);
    expect(two.icons).toEqual([place('b', 5, 5), place('a', 1, 1)]);
    expect(deskReducer(two, { kind: 'rename-icon', from: 'a', to: 'z' }, AREA).icons).toEqual([place('b', 5, 5), place('z', 1, 1)]);
    expect(deskReducer(two, { kind: 'background', to: { id: 'dawn', calm: true } }, AREA).background).toEqual({ id: 'dawn', calm: true });
  });

  it('are the same desktop when an action changes nothing', () => {
    const one: DeskState = deskReducer(EMPTY_DESK, { kind: 'place-icons', places: [place('a', 1, 1)] }, AREA);
    expect(deskReducer(one, { kind: 'place-icons', places: [] }, AREA)).toBe(one);
    expect(deskReducer(one, { kind: 'rename-icon', from: 'nobody', to: 'x' }, AREA)).toBe(one);
  });

  it('keep a bounded number of places, the ones touched last', () => {
    const many: IconPlace[] = Array.from({ length: MAX_ICON_PLACES + 20 }, (_: unknown, i: number): IconPlace => place(`k${i}`, i, 0));
    const state: DeskState = deskReducer(EMPTY_DESK, { kind: 'place-icons', places: many }, AREA);
    expect(state.icons).toHaveLength(MAX_ICON_PLACES);
    expect(state.icons[0].key).toBe('k0');
  });

  it('come back as they were kept', () => {
    const desk: DeskState = { ...EMPTY_DESK, icons: [place('file:notes.txt', 3, 2)], background: { id: 'grid', calm: false } };
    const kept: unknown = structuredClone(keptDeskRecord(withMemory(EMPTY_RECORD, 'n1', { ...memory(desk), home: '/Desktop/Lab' }, 5)));
    expect(memoryOf(readDeskRecord(kept), 'n1')).toEqual({ ...memory(desk), home: '/Desktop/Lab' });
  });

  const old = (desk: Record<string, unknown>): unknown => ({ store_version: 1, style: null, themes: [], nodes: [{ node: 'n1', at: 1, folder: null, recents: [], desk }] });
  it('are none for a desktop kept before it had them, whose windows are untouched', () => {
    const windows: unknown[] = [{ id: 1, app: { kind: 'files' }, rect: { x: 1, y: 2, w: 900, h: 500 }, mode: 'normal', minimised: false }];
    const read: DeskMemory | null = memoryOf(readDeskRecord(old({ windows, nextId: 2, focused: 1 })), 'n1');
    expect(read).toEqual(memory({ ...EMPTY_DESK, windows: windows as DeskState['windows'], nextId: 2, focused: 1 }));
  });

  it('read as the look\'s own ground when this client does not know the background, and are refused when they are no places at all', () => {
    const base: Record<string, unknown> = { windows: [], nextId: 1, focused: null };
    expect(memoryOf(readDeskRecord(old({ ...base, background: { id: 'lava', calm: false } })), 'n1')?.desk.background).toBeNull();
    expect((): unknown => readDeskRecord(old({ ...base, icons: [{ key: 'a', cell: { c: -1, r: 0 } }] }))).toThrow();
    expect((): unknown => readDeskRecord(old({ ...base, icons: [{ key: '', cell: { c: 0, r: 0 } }] }))).toThrow();
  });
});
