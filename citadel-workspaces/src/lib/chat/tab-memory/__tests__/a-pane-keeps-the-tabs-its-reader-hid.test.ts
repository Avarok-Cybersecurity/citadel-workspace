/**
 * The tabs a person hid in a space's pane: kept with the pane's open tab, per account and node, on
 * this device. Hiding the tab in front leaves the page in front; a record written before tabs
 * could be hidden reads as nothing hidden.
 *
 * Real: the rules, the codec, the store and its lock turns, over a Map where IndexedDB would be.
 */
import { describe, expect, it } from 'vitest';
import { MAX_HIDDEN_PER_PANE, NO_TABS, applyChange, noteChange, stateOf, EMPTY_MEMORY, type TabMemory, type TabState } from '../tab-memory-rules';
import { TAB_MEMORY_VERSION, keptTabMemory, readTabMemory } from '../tab-memory-codec';
import { memoryTabMemory } from './doubles/memory-tab-memory';
import type { TabMemoryStore } from '../tab-memory-store';

const PANE = { key: 'pane:n1', node: 'n1', pane: true } as const;

describe('the tabs a person hid in a pane', () => {
  it('hides once, and shows again', () => {
    const hidden: TabState = [{ kind: 'hide', id: 'app:a' } as const, { kind: 'hide', id: 'app:a' } as const, { kind: 'hide', id: 'app:b' } as const].reduce(applyChange, NO_TABS);
    expect(hidden.hidden).toEqual(['app:a', 'app:b']);
    expect(applyChange(hidden, { kind: 'show', id: 'app:a' }).hidden).toEqual(['app:b']);
  });

  it('leaves the page in front when the tab in front is hidden, and any other tab where it was', () => {
    const onA: TabState = applyChange(NO_TABS, { kind: 'activate', id: 'app:a' });
    expect(applyChange(onA, { kind: 'hide', id: 'app:a' }).active).toBeNull();
    expect(applyChange(onA, { kind: 'hide', id: 'app:b' }).active).toBe('app:a');
  });

  it('keeps a pane whose only state is a hidden tab, and drops it once that tab is shown', () => {
    const kept: TabMemory = noteChange(EMPTY_MEMORY, PANE, { kind: 'hide', id: 'app:a' }, 1);
    expect(stateOf(kept, PANE.key).hidden).toEqual(['app:a']);
    expect(noteChange(kept, PANE, { kind: 'show', id: 'app:a' }, 2).chats).toEqual([]);
  });

  it('keeps the newest when more are hidden than a pane holds', () => {
    let state: TabState = NO_TABS;
    for (let i: number = 0; i <= MAX_HIDDEN_PER_PANE; i += 1) state = applyChange(state, { kind: 'hide', id: `app:${i}` });
    expect(state.hidden).toHaveLength(MAX_HIDDEN_PER_PANE);
    expect(state.hidden[0]).toBe('app:1');
  });

  it('is written and read back whole', () => {
    const memory: TabMemory = noteChange(EMPTY_MEMORY, PANE, { kind: 'hide', id: 'app:a' }, 5);
    expect(readTabMemory(structuredClone(keptTabMemory(memory)))).toEqual(memory);
  });

  it('reads a record from before tabs could be hidden as nothing hidden', () => {
    const before: unknown = { store_version: TAB_MEMORY_VERSION, chats: [{ key: 'pane:n1', node: 'n1', tabs: [], active: 'chat', at: 3 }] };
    expect(stateOf(readTabMemory(before), 'pane:n1')).toEqual({ tabs: [], active: 'chat', hidden: [] });
  });

  it('refuses a hidden list that is not tab keys', () => {
    const odd: unknown = { store_version: TAB_MEMORY_VERSION, chats: [{ key: 'pane:n1', node: 'n1', tabs: [], active: null, at: 3, hidden: [7] }] };
    expect((): unknown => readTabMemory(odd)).toThrow(/not in the shape/);
  });

  it('is one account\'s, in one space', async () => {
    const device: TabMemoryStore = memoryTabMemory();
    await device.forPane(7n, 'n1').change({ kind: 'hide', id: 'app:a' });
    expect((await device.forPane(7n, 'n1').load()).hidden).toEqual(['app:a']);
    expect((await device.forPane(7n, 'n2').load()).hidden).toEqual([]);
    expect((await device.forPane(9n, 'n1').load()).hidden).toEqual([]);
  });
});
