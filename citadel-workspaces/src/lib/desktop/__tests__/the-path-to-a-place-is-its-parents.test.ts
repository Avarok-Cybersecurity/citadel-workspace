import { describe, expect, it } from 'vitest';
import { pathTo, type MapNode, type MapStep } from '../desk-map';

const NODES: ReadonlyMap<string, MapNode> = new Map([
  ['hw', { id: 'hw', name: 'Halden Works', kind: 'Workspace', parent: null, children: ['ops'] }],
  ['ops', { id: 'ops', name: 'Operations', kind: 'Office', parent: 'hw', children: ['room'] }],
  ['room', { id: 'room', name: 'Incident desk', kind: 'Room', parent: 'ops', children: [] }],
  ['lost', { id: 'lost', name: 'Lost', kind: 'Room', parent: 'not-known', children: [] }],
]);
const names = (id: string): string[] => pathTo(id, (at: string): MapNode | null => NODES.get(at) ?? null).map((step: MapStep): string => step.name);

describe('the path to a place', () => {
  it('goes from the workspace down to it', () => expect(names('room')).toEqual(['Halden Works', 'Operations', 'Incident desk']));
  it('begins where the page stops knowing', () => expect(names('lost')).toEqual(['Lost']));
  it('is empty for a place the page does not know', () => expect(names('nowhere')).toEqual([]));
});
