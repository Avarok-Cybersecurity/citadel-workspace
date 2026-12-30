/**
 * "+" is there for everyone who can see a space and opens that person's own Desktop tab: kept
 * for their account, in that space, on this device, and never written to the space. It closes
 * like an app tab (the "×" beside it, Delete, a row of the menu), and closing it leaves the page.
 *
 * Real: `useNodeTabs`, the row, the menu and the account's tab memory (rules, codec, store,
 * locks, over a Map where IndexedDB would be). Doubles, as in the-tab-row-shows-what-the-node-has:
 * the chat and call components, the permission hook (its answer is the input here; nothing is
 * granted, so this is a member who may change nothing) and the writer, which records.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { INSTALLS_UNKNOWN } from '@/lib/node-tabs/installed-tabs';
import { forgetAllTabs } from '@/lib/node-tabs/tab-memory';
import { memoryTabMemory } from '@/lib/chat/tab-memory/__tests__/doubles/memory-tab-memory';
import type { TabMemoryStore } from '@/lib/chat/tab-memory/tab-memory-store';
import { pageScreen } from '@/lib/fullscreen/page-screen';

vi.mock('../../NodeChat', () => ({ NodeChat: (): JSX.Element => <div data-testid="chat-view" /> }));
vi.mock('@/components/call/GroupCallControls', () => ({ GroupCallControls: (): JSX.Element => <div /> }));
vi.mock('@/components/call/GroupCallDock', () => ({ GroupCallDock: (): JSX.Element => <div /> }));
vi.mock('@/hooks/use-domain-call-members', () => ({ useDomainCallMembers: (): unknown => ({ callable: [], notConnected: [] }) }));
vi.mock('@/hooks/use-permission', () => ({ usePermission: (): unknown => ({ allowed: false, loading: false, unanswered: false, answered: true }) }));

const { NodeTabs } = await import('../NodeTabs');
const { useNodeTabs } = await import('../use-node-tabs');
type Model = import('../use-node-tabs').NodeTabsModel;

const writes: unknown[] = [];
let device: TabMemoryStore = memoryTabMemory();

function Pane({ account = 7n, node = 'n1', apps = [] }: { account?: bigint; node?: string; apps?: string[] }): JSX.Element {
  const model: Model = useNodeTabs({
    nodeId: node, chatEnabled: false, nodeMetadata: { app_tabs: apps }, workspaceMetadata: { default_app_tabs: [] }, here: INSTALLS_UNKNOWN,
    writer: { writeNodeTabs: async (...sent: unknown[]): Promise<void> => { writes.push(sent); }, setDefaultAppTabs: async (...sent: unknown[]): Promise<void> => { writes.push(sent); } },
    memory: device.forPane(account, node),
  });
  return (
    <NodeTabs screen={pageScreen} model={model} contentView={<div data-testid="the-page" />} chatChannelId={null} nodeId={node} roomName="Platform"
      currentUserId="1" currentUserName="alice" currentUserCid={account} rules={null}
      appPanel={(appId: string): JSX.Element => <div data-testid={`panel-${appId}`} />} desktopPanel={<div data-testid="the-desktop" />} />
  );
}

const tabNames = (): string[] => within(screen.getByRole('tablist')).getAllByRole('tab').map((t: HTMLElement): string => t.textContent ?? '');
const openApps = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Open apps' }));
const selected = (): string => screen.getByRole('tab', { selected: true }).textContent ?? '';

describe('the Desktop tab', () => {
  beforeEach((): void => { cleanup(); forgetAllTabs(); writes.length = 0; device = memoryTabMemory(); });

  it('is opened by "+", which a member who may change nothing has too, on a space with only its page', async () => {
    render(<Pane />);
    expect(tabNames()).toEqual(['Page']);
    await openApps();
    expect(tabNames()).toEqual(['Page', 'Desktop']);
    expect(selected()).toBe('Desktop');
    expect(screen.getByTestId('the-desktop')).toBeTruthy();
    expect(screen.queryByTestId('the-page')).toBeNull();
    // Pressing "+" again goes back to the one Desktop tab; there is never a second.
    await userEvent.click(screen.getByRole('tab', { name: 'Page' }));
    await openApps();
    expect(tabNames()).toEqual(['Page', 'Desktop']);
    expect(selected()).toBe('Desktop');
    expect(writes).toEqual([]);
  });

  it('is kept for this account in this space, and is nobody else\'s and nowhere else', async () => {
    const first: ReturnType<typeof render> = render(<Pane />);
    await openApps();
    await waitFor(async (): Promise<void> => expect((await device.forPane(7n, 'n1').load()).tabs.map((t): string => t.id)).toEqual(['desktop']));
    first.unmount();
    forgetAllTabs();

    render(<Pane />);
    await waitFor((): void => expect(tabNames()).toEqual(['Page', 'Desktop']));
    expect(selected()).toBe('Desktop');
    cleanup();
    render(<Pane node="n2" />);
    await new Promise((r: (v: unknown) => void) => setTimeout(r, 0));
    expect(tabNames()).toEqual(['Page']);
    cleanup();
    render(<Pane account={9n} />);
    await new Promise((r: (v: unknown) => void) => setTimeout(r, 0));
    expect(tabNames()).toEqual(['Page']);
  });

  it.each<[string, () => Promise<void>]>([
    ['the "×" beside it', async (): Promise<void> => userEvent.click(screen.getByTestId('node-tab-hide-desktop'))],
    ['Delete on the tab', async (): Promise<void> => { screen.getByRole('tab', { name: 'Desktop' }).focus(); await userEvent.keyboard('{Delete}'); }],
    ['a row of the tab menu', async (): Promise<void> => { await userEvent.click(screen.getByRole('button', { name: 'Tab options' })); await userEvent.click(screen.getByRole('menuitem', { name: 'Close the Desktop tab' })); }],
  ])('closes by %s, which leaves the page open and keeps it closed', async (_how: string, close: () => Promise<void>) => {
    const first: ReturnType<typeof render> = render(<Pane apps={['com.acme.kanban']} />);
    await openApps();
    await close();
    expect(tabNames()).toEqual(['Page', 'Kanban']);
    expect(selected()).toBe('Page');
    expect(screen.getByTestId('the-page')).toBeTruthy();
    await waitFor(async (): Promise<void> => expect((await device.forPane(7n, 'n1').load()).tabs).toEqual([]));
    first.unmount();
    forgetAllTabs();
    render(<Pane apps={['com.acme.kanban']} />);
    await new Promise((r: (v: unknown) => void) => setTimeout(r, 0));
    expect(tabNames()).toEqual(['Page', 'Kanban']);
    expect(writes).toEqual([]);
  });

  it('has its "×" beside the tab, not in it, and from md up only, as an app tab has', async () => {
    render(<Pane />);
    await openApps();
    const close: HTMLElement = screen.getByTestId('node-tab-hide-desktop');
    expect(close.closest('[role="tab"]')).toBeNull();
    expect(close.previousElementSibling?.getAttribute('role')).toBe('tab');
    expect(close.className).toMatch(/(^| )hidden( |$)/);
    expect(close.className).toContain('md:flex');
    expect(close.getAttribute('title')).toBe('Close the Desktop tab');
  });

  it('has no "+" where the pane has no desktop to open', () => {
    function Bare(): JSX.Element {
      const model: Model = useNodeTabs({ nodeId: 'n1', chatEnabled: false, nodeMetadata: {}, workspaceMetadata: {}, here: INSTALLS_UNKNOWN, writer: { writeNodeTabs: async (): Promise<void> => undefined, setDefaultAppTabs: async (): Promise<void> => undefined }, memory: null });
      return <NodeTabs screen={pageScreen} model={model} contentView={<div />} chatChannelId={null} nodeId="n1" roomName="Platform" currentUserId="1" currentUserName="alice" currentUserCid={7n} rules={null} appPanel={(): JSX.Element => <div />} desktopPanel={null} />;
    }
    render(<Bare />);
    expect(screen.queryByRole('button', { name: 'Open apps' })).toBeNull();
  });
});
