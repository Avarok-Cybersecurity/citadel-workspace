/**
 * A tab can be asked for from outside its pane (Home's "14:00 Importer capacity check" opens a
 * space's Calendar): the pane on screen for that space opens it at once, and a space not on screen
 * opens on it when it is next shown. A request for another space changes nothing here.
 *
 * Real: useNodeTabs, askForTab and the tab memory. Doubles: the permission hook and the toast.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { askForTab, forgetAllTabs } from '@/lib/node-tabs/tab-memory';

vi.mock('@/hooks/use-permission', () => ({ usePermission: (): unknown => ({ allowed: true, loading: false, unanswered: false, answered: true }) }));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

const { useNodeTabs } = await import('../use-node-tabs');
type Model = import('../use-node-tabs').NodeTabsModel;

const usePane = (nodeId: string): Model => useNodeTabs({
  nodeId, chatEnabled: true, nodeMetadata: { app_tabs: ['net.avarok.calendar'] }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN,
  writer: { writeNodeTabs: async (): Promise<void> => undefined, setDefaultAppTabs: async (): Promise<void> => undefined }, memory: null,
});

describe('a tab asked for from outside its pane', () => {
  afterEach(forgetAllTabs);

  it('opens in the pane already on screen (control: a request for another space does not)', () => {
    const { result } = renderHook((): Model => usePane('rel'));
    expect(result.current.active).toBe('content');
    act((): void => askForTab('design', 'app:net.avarok.calendar'));
    expect(result.current.active).toBe('content');
    act((): void => askForTab('rel', 'app:net.avarok.calendar'));
    expect(result.current.active).toBe('app:net.avarok.calendar');
  });

  it('is where a space not yet on screen opens', () => {
    askForTab('ops', 'app:net.avarok.calendar');
    const { result } = renderHook((): Model => usePane('ops'));
    expect(result.current.active).toBe('app:net.avarok.calendar');
  });
});
