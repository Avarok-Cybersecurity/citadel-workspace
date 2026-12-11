/**
 * The tab a space's pane was left on comes back in a window that has no memory of its own (a new
 * window, the installed app, after signing in again): the account's device record says which.
 * A choice already made in this window, or a deep link, wins over it.
 *
 * Real: useNodeTabs, the window's memory (sessionStorage) and the account's (rules, store, locks
 * over a Map for IndexedDB). Doubles: the permission hook and the toast, as beside it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor, act, type RenderHookResult } from '@testing-library/react';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { forgetAllTabs, rememberTab } from '@/lib/node-tabs/tab-memory';
import { memoryTabMemory } from '@/lib/chat/tab-memory/__tests__/doubles/memory-tab-memory';
import type { TabMemoryPort, TabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';

vi.mock('@/hooks/use-permission', () => ({ usePermission: (): unknown => ({ allowed: true, loading: false, unanswered: false, answered: true }) }));
vi.mock('@/hooks/use-toast', () => ({ toast: vi.fn() }));

const { useNodeTabs } = await import('../use-node-tabs');
type Model = import('../use-node-tabs').NodeTabsModel;

const ME: bigint = 7n;
const usePane = (nodeId: string, memory: TabMemoryPort): Model => useNodeTabs({
  nodeId, chatEnabled: true, nodeMetadata: { app_tabs: ['net.avarok.calendar'] }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN,
  writer: { writeNodeTabs: async (): Promise<void> => undefined, setDefaultAppTabs: async (): Promise<void> => undefined }, memory,
});

describe('a space\'s open tab in a new window', () => {
  afterEach(forgetAllTabs);

  it('is the one the account left it on', async () => {
    const device: TabMemoryStore = memoryTabMemory();
    const first: RenderHookResult<Model, unknown> = renderHook((): Model => usePane('n1', device.forPane(ME, 'n1')));
    act((): void => first.result.current.select('chat'));
    await waitFor(async (): Promise<void> => expect((await device.forPane(ME, 'n1').load()).active).toBe('chat'));
    first.unmount();
    forgetAllTabs(); // a new window: its sessionStorage is empty

    const fresh: RenderHookResult<Model, unknown> = renderHook((): Model => usePane('n1', device.forPane(ME, 'n1')));
    await waitFor((): void => expect(fresh.result.current.active).toBe('chat'));
  });

  it('gives way to what this window chose itself', async () => {
    const device: TabMemoryStore = memoryTabMemory();
    await device.forPane(ME, 'n1').change({ kind: 'activate', id: 'chat' });
    rememberTab('n1', 'app:net.avarok.calendar');
    const pane: RenderHookResult<Model, unknown> = renderHook((): Model => usePane('n1', device.forPane(ME, 'n1')));
    await act(async (): Promise<void> => { await new Promise((r: (v: unknown) => void) => setTimeout(r, 0)); });
    expect(pane.result.current.active).toBe('app:net.avarok.calendar');
  });

  it('is not another account\'s', async () => {
    const device: TabMemoryStore = memoryTabMemory();
    await device.forPane(9n, 'n1').change({ kind: 'activate', id: 'chat' });
    const pane: RenderHookResult<Model, unknown> = renderHook((): Model => usePane('n1', device.forPane(ME, 'n1')));
    await act(async (): Promise<void> => { await new Promise((r: (v: unknown) => void) => setTimeout(r, 0)); });
    expect(pane.result.current.active).toBe('content');
  });
});
