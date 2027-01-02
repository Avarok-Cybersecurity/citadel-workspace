/**
 * The rules for a conversation's kept tabs, with no storage: open, close, reorder, activate,
 * the caps, and what is shown on return when a tab's document can no longer open.
 */
import { describe, expect, it } from 'vitest';
import {
  EMPTY_MEMORY, MAX_CHATS, MAX_TABS_PER_CHAT, NO_TABS, applyChange, forgetWhere, noteChange, restoredState, stateOf,
  type KeptTab, type TabChange, type TabMemory, type TabState,
} from '../tab-memory-rules';

const tab = (id: string): KeptTab => ({ id, title: `Doc ${id}` });
const ids = (state: TabState): string[] => state.tabs.map((t: KeptTab): string => t.id);
const run = (changes: readonly TabChange[], from: TabState = NO_TABS): TabState => changes.reduce(applyChange, from);
const CHAT = { key: '42', node: null, pane: false } as const;

describe('a conversation\'s kept tabs', () => {
  it('opens at the end, and opening an open tab only brings it to front', () => {
    const state: TabState = run([{ kind: 'open', tab: tab('a') }, { kind: 'open', tab: tab('b') }, { kind: 'open', tab: tab('a') }]);
    expect(ids(state)).toEqual(['a', 'b']);
    expect(state.active).toBe('a');
  });

  it('moves a tab to the place it was dropped, clamped to the row', () => {
    const three: TabState = run([{ kind: 'open', tab: tab('a') }, { kind: 'open', tab: tab('b') }, { kind: 'open', tab: tab('c') }]);
    expect(ids(applyChange(three, { kind: 'move', id: 'c', to: 0 }))).toEqual(['c', 'a', 'b']);
    expect(ids(applyChange(three, { kind: 'move', id: 'a', to: 99 }))).toEqual(['b', 'c', 'a']);
    expect(ids(applyChange(three, { kind: 'move', id: 'a', to: -3 }))).toEqual(['a', 'b', 'c']);
    expect(applyChange(three, { kind: 'move', id: 'gone', to: 0 })).toBe(three);
  });

  it('closing the tab in front puts Messages in front; closing another keeps it', () => {
    const two: TabState = run([{ kind: 'open', tab: tab('a') }, { kind: 'open', tab: tab('b') }]);
    expect(applyChange(two, { kind: 'close', id: 'b' })).toEqual({ tabs: [tab('a')], active: null, hidden: [] });
    expect(applyChange(two, { kind: 'close', id: 'a' })).toEqual({ tabs: [tab('b')], active: 'b', hidden: [] });
  });

  it('follows a rename without moving the tab or what is in front', () => {
    const two: TabState = run([{ kind: 'open', tab: tab('a') }, { kind: 'open', tab: tab('b') }]);
    expect(applyChange(two, { kind: 'retitle', id: 'a', title: 'Budget' })).toEqual({ tabs: [{ id: 'a', title: 'Budget' }, tab('b')], active: 'b', hidden: [] });
  });

  it('keeps at most MAX_TABS_PER_CHAT, dropping the leftmost, never the one just opened', () => {
    const many: TabChange[] = Array.from({ length: MAX_TABS_PER_CHAT + 2 }, (_v: unknown, i: number): TabChange => ({ kind: 'open', tab: tab(`t${i}`) }));
    const state: TabState = run(many);
    expect(state.tabs).toHaveLength(MAX_TABS_PER_CHAT);
    expect(ids(state)[0]).toBe('t2');
    expect(state.active).toBe(`t${MAX_TABS_PER_CHAT + 1}`);
  });
});

describe('the account\'s memory', () => {
  it('keeps the latest change first and forgets a conversation left with nothing open', () => {
    let memory: TabMemory = noteChange(EMPTY_MEMORY, CHAT, { kind: 'open', tab: tab('a') }, 1);
    memory = noteChange(memory, { key: '43', node: null, pane: false }, { kind: 'open', tab: tab('b') }, 2);
    expect(memory.chats.map((c) => c.key)).toEqual(['43', '42']);
    memory = noteChange(memory, CHAT, { kind: 'close', id: 'a' }, 3);
    expect(memory.chats.map((c) => c.key)).toEqual(['43']);
  });

  it('never keeps a document in front that is not open in the conversation', () => {
    const memory: TabMemory = noteChange(EMPTY_MEMORY, CHAT, { kind: 'activate', id: 'never-opened' }, 1);
    expect(stateOf(memory, '42')).toEqual(NO_TABS);
  });

  it('keeps a pane\'s active tab, which is no document', () => {
    const memory: TabMemory = noteChange(EMPTY_MEMORY, { key: 'pane:n1', node: 'n1', pane: true }, { kind: 'activate', id: 'chat' }, 1);
    expect(stateOf(memory, 'pane:n1')).toEqual({ tabs: [], active: 'chat', hidden: [] });
  });

  it('keeps at most MAX_CHATS conversations, the least recently changed going first', () => {
    let memory: TabMemory = EMPTY_MEMORY;
    for (let i: number = 0; i <= MAX_CHATS; i += 1) memory = noteChange(memory, { key: `c${i}`, node: null, pane: false }, { kind: 'open', tab: tab('a') }, i);
    expect(memory.chats).toHaveLength(MAX_CHATS);
    expect(memory.chats.some((c) => c.key === 'c0')).toBe(false);
    expect(memory.chats[0]?.key).toBe(`c${MAX_CHATS}`);
  });

  it('forgets the conversations of a deleted space', () => {
    let memory: TabMemory = noteChange(EMPTY_MEMORY, { key: 'node:ch', node: 'n1', pane: false }, { kind: 'open', tab: tab('a') }, 1);
    memory = noteChange(memory, CHAT, { kind: 'open', tab: tab('b') }, 2);
    expect(forgetWhere(memory, (c) => c.node === 'n1').chats.map((c) => c.key)).toEqual(['42']);
  });
});

describe('on return', () => {
  it('drops tabs that can no longer open, and puts Messages in front if the active one was among them', () => {
    const state: TabState = run([{ kind: 'open', tab: tab('keep') }, { kind: 'open', tab: tab('gone') }]);
    expect(restoredState(state, (t: KeptTab): boolean => t.id !== 'gone')).toEqual({ tabs: [tab('keep')], active: null, hidden: [] });
    expect(restoredState({ ...state, active: 'keep' }, (t: KeptTab): boolean => t.id !== 'gone')).toEqual({ tabs: [tab('keep')], active: 'keep', hidden: [] });
  });
});
