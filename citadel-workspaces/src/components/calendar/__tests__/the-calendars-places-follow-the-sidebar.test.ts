import { describe, expect, it } from 'vitest';
import { chatLabel, pagesInTreeOrder, type PlaceNode } from '../use-calendar-places';

const node = (id: string, parent_id: string | null, children: string[]): PlaceNode => ({ id, name: id.toUpperCase(), parent_id, children });

describe('the places the Calendar lists', () => {
  it('lists pages as the sidebar does: each before the pages below it, in its children’s order', () => {
    const tree: Record<string, PlaceNode> = { b: node('b', 'root', ['b1']), root: node('root', null, ['b', 'a']), a: node('a', 'root', []), b1: node('b1', 'b', []) };
    expect(pagesInTreeOrder(tree).map((p) => p.id)).toEqual(['root', 'b', 'b1', 'a']);
  });

  it('keeps a page whose parent it cannot see, as a root of its own', () => {
    expect(pagesInTreeOrder({ x: node('x', 'hidden', []) }).map((p) => p.id)).toEqual(['x']);
  });

  it('names a chat by who is in it', () => {
    expect(chatLabel({ kind: 'peer_chat', peer: 'bob' })).toBe('Chat with bob');
    expect(chatLabel({ kind: 'group_chat', groupId: 'g', members: ['bob', 'carol'] })).toBe('Group chat with bob, carol');
    expect(chatLabel({ kind: 'group_chat', groupId: 'g', members: ['bob', 'carol', 'dan', 'erin'] })).toBe('Group chat with bob, carol and 2 others');
    expect(chatLabel({ kind: 'group_chat', groupId: 'g', members: ['bob', 'dan'] })).not.toBe(chatLabel({ kind: 'group_chat', groupId: 'h', members: ['bob', 'carol'] }));
  });
});
