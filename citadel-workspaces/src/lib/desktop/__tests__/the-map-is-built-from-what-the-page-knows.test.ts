/**
 * The map one zoom out of a desktop: this space, its parent, up to the workspace, each with its
 * own desktop first and then the spaces inside it the person may see. A tile says its name, its
 * level's name and the windows this person left open there, and nothing it does not know.
 */
import { describe, expect, it } from 'vitest';
import { MAX_TILES, mapLevels, pathTo, type MapLevel, type MapNode, type MapTile } from '../desk-map';
import type { WindowApp } from '../window-types';

const TREE: Record<string, MapNode> = {
  hw: { id: 'hw', name: 'Halden Works', kind: 'Workspace', parent: null, children: ['ops', 'studio', 'secret'] },
  ops: { id: 'ops', name: 'Operations', kind: 'Office', parent: 'hw', children: ['room', 'cap'] },
  studio: { id: 'studio', name: 'Design studio', kind: 'Office', parent: 'hw', children: [] },
  room: { id: 'room', name: 'Incident desk', kind: 'Room', parent: 'ops', children: [] },
  cap: { id: 'cap', name: 'Capacity room', kind: 'Room', parent: 'ops', children: [] },
};
const node = (id: string): MapNode | null => TREE[id] ?? null;
const OPEN: Record<string, readonly WindowApp[]> = { room: [{ kind: 'files' }, { kind: 'app', appId: 'a.b' }, { kind: 'files' }, { kind: 'launcher' }], ops: [{ kind: 'app', appId: 'c.d' }] };
const open = (id: string): readonly WindowApp[] => OPEN[id] ?? [];
const names = (level: MapLevel): string[] => level.tiles.map((t: MapTile): string => t.name);

describe('the map', () => {
  it('goes from the space outward to the workspace, each level its own desktop first, then what is inside it', () => {
    const levels: MapLevel[] = mapLevels('room', node, open);
    expect(levels.map((l: MapLevel): string => l.name)).toEqual(['Operations', 'Halden Works']);
    expect(names(levels[0])).toEqual(['Operations', 'Incident desk', 'Capacity room']);
    expect(levels[0].tiles.map((t: MapTile): boolean => t.own)).toEqual([true, false, false]);
  });
  it('never opens on a map of one card: a space with nothing inside it is first shown among its neighbours', () => {
    expect(mapLevels('room', node, open)[0].tiles.length).toBeGreaterThan(1);
    expect(mapLevels('ops', node, open).map((l: MapLevel): string => l.name)).toEqual(['Operations', 'Halden Works']);
    const alone = (id: string): MapNode | null => (id === 'w' ? { id: 'w', name: 'Solo', kind: 'Workspace', parent: null, children: [] } : null);
    expect(names(mapLevels('w', alone, open)[0])).toEqual(['Solo']);
  });
  it('says the path to a desktop, outermost first', () => {
    expect(pathTo('room', node)).toEqual([{ nodeId: 'hw', name: 'Halden Works' }, { nodeId: 'ops', name: 'Operations' }, { nodeId: 'room', name: 'Incident desk' }]);
    expect(pathTo('nowhere', node)).toEqual([]);
  });
  it('leaves out a space the page does not know: one the person may not see', () => {
    expect(names(mapLevels('ops', node, open)[1])).toEqual(['Halden Works', 'Operations', 'Design studio']);
  });
  it('says where the person is, on every level', () => {
    expect(mapLevels('room', node, open).map((l: MapLevel): string[] => l.tiles.filter((t: MapTile): boolean => t.here).map((t: MapTile): string => t.name))).toEqual([['Incident desk'], []]);
  });
  it('shows the windows this person left open there, each app once, never the launcher', () => {
    const tile: MapTile = mapLevels('room', node, open)[0].tiles[1];
    expect(tile.apps).toEqual([{ kind: 'files' }, { kind: 'app', appId: 'a.b' }]);
    expect(tile.kind).toBe('Room');
  });
  it('a tile that knows nothing has no apps, and nothing else to say', () => {
    expect(mapLevels('room', node, open)[0].tiles[2]).toEqual({ nodeId: 'cap', name: 'Capacity room', kind: 'Room', own: false, here: false, apps: [] });
  });
  it('is empty for a space the page does not know, ends at a missing parent, and survives a loop', () => {
    expect(mapLevels('nowhere', node, open)).toEqual([]);
    const orphan = (id: string): MapNode | null => (id === 'x' ? { id: 'x', name: 'X', kind: 'Room', parent: 'gone', children: [] } : null);
    expect(mapLevels('x', orphan, open)).toHaveLength(1);
    const loop = (id: string): MapNode | null => ({ id, name: id, kind: 'Room', parent: id === 'a' ? 'b' : 'a', children: [] });
    expect(mapLevels('a', loop, open)).toHaveLength(1);
  });
  it('bounds a level', () => {
    const wide = (id: string): MapNode | null => (id === 'root' ? { id, name: 'Root', kind: 'Workspace', parent: null, children: Array.from({ length: 500 }, (_: unknown, i: number): string => `c${i}`) } : { id, name: id, kind: 'Room', parent: 'root', children: [] });
    expect(mapLevels('root', wide, open)[0].tiles).toHaveLength(MAX_TILES);
  });
});
