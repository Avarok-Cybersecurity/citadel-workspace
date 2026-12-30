/**
 * Closing an app tab hides it for the person who closed it, in this space, on this device; the
 * node's own list is not written. Removing it for everyone is a separate row for who may change
 * the space, and asks first. Page and Chat cannot be closed. A hidden tab has a way back.
 *
 * Real: `useNodeTabs`, the row, the menu, the confirmation, Sonner's toaster (for Undo) and the
 * account's tab memory (rules, codec, store, locks, over a Map where IndexedDB would be).
 * Doubles, as in the-tab-row-shows-what-the-node-has: the chat and call components, the
 * permission hook (its answer is the input here) and the writer, which records what would be sent.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from 'sonner';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { forgetAllTabs, rememberTab } from '@/lib/node-tabs/tab-memory';
import { memoryTabMemory } from '@/lib/chat/tab-memory/__tests__/doubles/memory-tab-memory';
import type { TabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';

const granted: Set<string> = new Set();

vi.mock('../../NodeChat', () => ({ NodeChat: (): JSX.Element => <div data-testid="chat-view" /> }));
vi.mock('@/components/call/GroupCallControls', () => ({ GroupCallControls: (): JSX.Element => <div /> }));
vi.mock('@/components/call/GroupCallDock', () => ({ GroupCallDock: (): JSX.Element => <div /> }));
vi.mock('@/hooks/use-domain-call-members', () => ({ useDomainCallMembers: (): unknown => ({ callable: [], notConnected: [] }) }));
vi.mock('@/hooks/use-permission', () => ({
  usePermission: (_domain: string, permission: string): unknown => ({ allowed: granted.has(permission), loading: false, unanswered: false, answered: true }),
}));

const { NodeTabs } = await import('../NodeTabs');
const { useNodeTabs } = await import('../use-node-tabs');
const { showsTabRow } = await import('../NodePane');
type Model = import('../use-node-tabs').NodeTabsModel;

const writes: Array<readonly string[] | null> = [];
/** What the space answers a write with; null accepts it. */
let refusal: string | null = null;
let device: TabMemoryStore = memoryTabMemory();
const APPS: string[] = ['com.acme.kanban', 'net.avarok.calendar'];

function Pane({ account = 7n, node = 'n1', chat = true }: { account?: bigint; node?: string; chat?: boolean }): JSX.Element {
  const model: Model = useNodeTabs({
    nodeId: node, chatEnabled: chat, nodeMetadata: { app_tabs: APPS }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN,
    writer: { writeNodeTabs: async (_n: string, appIds: readonly string[] | null): Promise<void> => { if (refusal !== null) throw new Error(refusal); writes.push(appIds); }, setDefaultAppTabs: async (): Promise<void> => undefined },
    memory: device.forPane(account, node),
  });
  return (
    <>
      <Toaster />
      <output data-testid="row-needed">{String(showsTabRow(model))}</output>
      <NodeTabs model={model} contentView={<div data-testid="the-page" />} chatChannelId={chat ? 'ch-1' : null} nodeId={node} roomName="Platform"
        currentUserId="1" currentUserName="alice" currentUserCid={account} rules={null}
        appPanel={(appId: string): JSX.Element => <div data-testid={`panel-${appId}`} />} onAdd={null} />
    </>
  );
}

const tabNames = (): string[] => within(screen.getByRole('tablist')).getAllByRole('tab').map((t: HTMLElement): string => t.textContent ?? '');
const closeOf = (key: string): HTMLElement => screen.getByTestId(`node-tab-hide-${key}`);

describe('closing an app tab', () => {
  beforeEach((): void => { cleanup(); forgetAllTabs(); granted.clear(); writes.length = 0; refusal = null; device = memoryTabMemory(); });

  it('gives each app tab a close control beside it, not inside it, and none to Page or Chat', () => {
    render(<Pane />);
    for (const app of APPS) {
      const close: HTMLElement = closeOf(`app:${app}`);
      expect(close.closest('[role="tab"]')).toBeNull();
      expect(close.querySelector('[role="tab"]')).toBeNull();
      expect(close.previousElementSibling?.getAttribute('role')).toBe('tab');
      // Drawn from md up only: on a phone hiding is a row of the menu.
      expect(close.className).toMatch(/(^| )hidden( |$)/);
      expect(close.className).toContain('md:flex');
    }
    expect(screen.queryByTestId('node-tab-hide-content')).toBeNull();
    expect(screen.queryByTestId('node-tab-hide-chat')).toBeNull();
  });

  it('hides the tab for this account in this space only, writing nothing to the space', async () => {
    const first: ReturnType<typeof render> = render(<Pane />);
    await userEvent.click(closeOf('app:com.acme.kanban'));
    expect(tabNames()).toEqual(['Page', 'Chat', 'Calendar']);
    await waitFor(async (): Promise<void> => expect((await device.forPane(7n, 'n1').load()).hidden).toEqual(['app:com.acme.kanban']));
    expect(writes).toEqual([]);
    first.unmount();

    // A new window of the same account: still hidden. Another space, or another account: not.
    forgetAllTabs();
    render(<Pane />);
    await waitFor((): void => expect(tabNames()).toEqual(['Page', 'Chat', 'Calendar']));
    cleanup();
    render(<Pane node="n2" />);
    await new Promise((r: (v: unknown) => void) => setTimeout(r, 0));
    expect(tabNames()).toEqual(['Page', 'Chat', 'Kanban', 'Calendar']);
    cleanup();
    render(<Pane account={9n} />);
    await new Promise((r: (v: unknown) => void) => setTimeout(r, 0));
    expect(tabNames()).toEqual(['Page', 'Chat', 'Kanban', 'Calendar']);
  });

  it('hides the focused app tab on Delete, with Undo; Delete on Page does nothing', async () => {
    render(<Pane />);
    screen.getByRole('tab', { name: 'Page' }).focus();
    await userEvent.keyboard('{Delete}');
    expect(tabNames()).toEqual(['Page', 'Chat', 'Kanban', 'Calendar']);

    await userEvent.click(screen.getByRole('tab', { name: 'Kanban' }));
    await userEvent.keyboard('{Delete}');
    expect(tabNames()).toEqual(['Page', 'Chat', 'Calendar']);
    expect(screen.getByTestId('the-page')).toBeTruthy();
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(tabNames()).toEqual(['Page', 'Chat', 'Kanban', 'Calendar']);
    await waitFor(async (): Promise<void> => expect((await device.forPane(7n, 'n1').load()).hidden).toEqual([]));
  });

  it('offers a member "hide" for the open app tab, and never "remove"', async () => {
    rememberTab('n1', 'app:com.acme.kanban');
    render(<Pane />);
    await userEvent.click(screen.getByRole('button', { name: 'Tab options' }));
    expect(screen.queryByRole('menuitem', { name: /Remove/ })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Hide the Kanban tab for me' }));
    expect(tabNames()).toEqual(['Page', 'Chat', 'Calendar']);
    expect(writes).toEqual([]);
  });

  it('keeps a way back to every hidden tab in the menu, even with only the page left', async () => {
    await device.forPane(7n, 'n1').change({ kind: 'hide', id: 'app:com.acme.kanban' });
    await device.forPane(7n, 'n1').change({ kind: 'hide', id: 'app:net.avarok.calendar' });
    render(<Pane chat={false} />);
    await waitFor((): void => expect(tabNames()).toEqual(['Page']));
    expect(screen.getByTestId('row-needed').textContent).toBe('true');
    await userEvent.click(screen.getByRole('button', { name: 'Tab options' }));
    expect(screen.getByRole('menuitem', { name: 'Show the Calendar tab' })).toBeTruthy();
    await userEvent.click(screen.getByRole('menuitem', { name: 'Show the Kanban tab' }));
    expect(tabNames()).toEqual(['Page', 'Kanban']);
  });

  it('asks before removing a tab for everyone, and removes only on yes', async () => {
    granted.add('UpdateNodeSettings');
    rememberTab('n1', 'app:com.acme.kanban');
    render(<Pane />);
    await userEvent.click(screen.getByRole('button', { name: 'Tab options' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove the Kanban tab for everyone' }));
    const ask: HTMLElement = await screen.findByRole('alertdialog', { name: 'Remove the Kanban tab for everyone?' });
    expect(writes).toEqual([]);
    await userEvent.click(within(ask).getByRole('button', { name: 'Keep the tab' }));
    expect(writes).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Tab options' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove the Kanban tab for everyone' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove for everyone' }));
    await waitFor((): void => expect(writes).toEqual([['net.avarok.calendar']]));
    await waitFor((): void => expect(screen.queryByRole('alertdialog')).toBeNull());
  });

  it('keeps the question up when the space refuses the removal, and says why', async () => {
    granted.add('UpdateNodeSettings');
    rememberTab('n1', 'app:com.acme.kanban');
    refusal = 'Only an owner may change these tabs.';
    render(<Pane />);
    await userEvent.click(screen.getByRole('button', { name: 'Tab options' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Remove the Kanban tab for everyone' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove for everyone' }));
    expect(await screen.findByText('Only an owner may change these tabs.')).toBeTruthy();
    expect(screen.getByRole('alertdialog', { name: 'Remove the Kanban tab for everyone?' })).toBeTruthy();
  });
});
