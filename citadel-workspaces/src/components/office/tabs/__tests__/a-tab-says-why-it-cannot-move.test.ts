/**
 * An app's tab can be moved among the app tabs; Page and Chat are always first. A row that cannot be
 * used says the true reason: the first app tab is not "at the end" when Chat is on its left.
 *
 * No mocks: the rows are a pure reading of the tab model.
 */
import { describe, it, expect } from 'vitest';
import { deriveTabList } from '@/lib/node-tabs/tab-list';
import { tabMoreActions } from '../TabMenu';
import type { NodeTabsModel } from '../use-node-tabs';
import type { MoreAction } from '../../OfficeMoreMenu';
import type { TabList } from '@/lib/node-tabs/tab-list';

const APPS: string[] = ['app.one', 'app.two', 'app.three'];
const NAMES: Map<string, { label: string; known: boolean }> = new Map(APPS.map((id: string, i: number) => [id, { label: ['One', 'Two', 'Three'][i], known: true }]));

function rowsWith(open: string, busy: boolean = false): Record<string, MoreAction> {
  const list: TabList = deriveTabList({ chatEnabled: true, node: { kind: 'list', appIds: APPS }, workspace: { kind: 'absent' } });
  const model: NodeTabsModel = { list, tabs: list.tabs, active: `app:${open}`, hidden: [], select: (): void => {}, canConfigure: true, canSetDefault: false, busy, change: async (): Promise<boolean> => true } as unknown as NodeTabsModel;
  return Object.fromEntries(tabMoreActions(model, NAMES, { hide: (): void => {}, askRemove: (): void => {} }).flat().map((row: MoreAction): [string, MoreAction] => [row.key, row]));
}

describe('moving an app\'s tab', () => {
  it('the first cannot go left, and says Page and Chat stay first', () => {
    const rows: Record<string, MoreAction> = rowsWith('app.one');
    expect(rows['tab-left'].blocked).toBe('One is the first app tab. Page and Chat stay before it.');
    expect(rows['tab-right'].blocked).toBeUndefined();
  });

  it('one in the middle goes either way', () => {
    const rows: Record<string, MoreAction> = rowsWith('app.two');
    expect(rows['tab-left'].blocked).toBeUndefined();
    expect(rows['tab-right'].blocked).toBeUndefined();
  });

  it('the last cannot go right, and says it is last', () => {
    const rows: Record<string, MoreAction> = rowsWith('app.three');
    expect(rows['tab-left'].blocked).toBeUndefined();
    expect(rows['tab-right'].blocked).toBe('Three is already the last tab.');
  });

  it('nothing moves while the last change is being saved', () => {
    expect(rowsWith('app.two', true)['tab-left'].blocked).toBe('Saving the last change…');
  });
});
