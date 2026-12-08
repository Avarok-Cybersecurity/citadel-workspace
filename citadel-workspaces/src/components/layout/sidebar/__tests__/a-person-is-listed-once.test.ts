/**
 * The sidebar lists a member with a direct chat once (member-dedupe.ts): under Conversations while
 * there is room there, else in the members list; never in neither.
 */
import { describe, expect, it } from 'vitest';
import { planDedupe, roomInRows, type DedupePlan } from '../member-dedupe';

const MEMBERS: readonly string[] = ['amy', 'bob', 'cat', 'dan', 'eve', 'fay', 'gus'];

describe('one row per person', () => {
  it('moves chats to Conversations while there is room, keeps the rest', () => {
    const plan: DedupePlan = planDedupe({ members: MEMBERS, shown: 5, chats: ['bob', 'dan', 'eve'], room: 2 });
    expect([...plan.moved]).toEqual(['bob', 'dan']);
    expect([...plan.kept]).toEqual(['eve']);
  });

  it('with no room keeps everyone where they are', () => {
    const plan: DedupePlan = planDedupe({ members: MEMBERS, shown: 5, chats: ['bob', 'dan'], room: -3 });
    expect(plan.moved.size).toBe(0);
    expect([...plan.kept]).toEqual(['bob', 'dan']);
  });

  it('always moves someone past "View all", who would otherwise be seen nowhere', () => {
    const plan: DedupePlan = planDedupe({ members: MEMBERS, shown: 5, chats: ['gus', 'amy'], room: 0 });
    expect([...plan.moved]).toEqual(['gus']);
    expect([...plan.kept]).toEqual(['amy']);
  });

  it('leaves a chat with someone who is not a member alone', () => {
    const plan: DedupePlan = planDedupe({ members: MEMBERS, shown: 5, chats: ['zed'], room: 5 });
    expect(plan.moved.size + plan.kept.size).toBe(0);
  });

  it('nobody is in both or neither', () => {
    for (let room: number = -2; room < 8; room += 1) {
      const chats: string[] = ['amy', 'cat', 'fay', 'gus', 'zed'];
      const plan: DedupePlan = planDedupe({ members: MEMBERS, shown: 5, chats, room });
      for (const name of chats.filter((c) => MEMBERS.includes(c))) expect(plan.moved.has(name) !== plan.kept.has(name)).toBe(true);
    }
  });

  it('counts the rows already moved as room, so the plan does not flip back once drawn', () => {
    expect(roomInRows(64, 0, 32)).toBe(2);
    expect(roomInRows(0, 2, 32)).toBe(2);
    expect(roomInRows(-40, 0, 32)).toBe(-2);
    expect(() => roomInRows(10, 0, 0)).toThrow(/no height/);
  });
});
