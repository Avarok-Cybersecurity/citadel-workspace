/**
 * Back from signing out, the document a person was working on is at the top of the chat's Recent
 * menu, and choosing it opens it: two key presses or taps, no scrolling the transcript for it.
 *
 * The real pane, hooks and store run over a recording transport; the agent's LocalDB is held in
 * memory (it is I/O behind a WebSocket). Signing out is the pane unmounting; signing back in is a
 * new pane over a new transport, on the same agent.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { ChatPane } from '../../ChatPane';
import { fakeMessage, fakeTransport, type FakeOptions } from '@/lib/chat/transport/__tests__/doubles/fake-transport';
import { memoryRecentStore } from '@/lib/chat/recent/__tests__/doubles/memory-recent-store';
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';

afterEach((): void => { cleanup(); clearAllDraftsForTests(); });

const ME: bigint = 1n;
const docMessage = (id: string, title: string, at: number): ChatMessage => ({
  ...fakeMessage(`m-${id}`, title, at, false), message_type: 'live_document', document_id: id, document_title: title,
});

/** Bob's CID: the chat this list is kept for. */
const BOB_CID: bigint = 77n;

const PEER: FakeOptions = {
  kind: 'peer', self: { cid: ME, username: 'me', displayName: 'You' }, counterpart: 'Bob',
  latest: { messages: [docMessage('cdoc-plan-1', 'Launch plan', 1_000), docMessage('cdoc-budget-1', 'Budget', 2_000), fakeMessage('m3', 'see you', 3_000, false)], older: null },
  stated: { markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: false, deliveryTicks: true },
  ports: { status: true, files: true, documents: true, settings: true, revise: true, reactions: true }, sendGate: 'allowed', recordsOnSend: true,
};

async function signIn(store: RecentStore): Promise<void> {
  const { transport } = fakeTransport(PEER);
  render(<ConfirmDialogProvider><ChatPane headerCarriesRecent={false} transport={{ ...transport, recent: store.forChat(ME, { kind: 'peer', cid: BOB_CID }) }} pause={null} header={() => <div />} titleBarNote={null} /></ConfirmDialogProvider>);
  await screen.findByText('see you');
}

/** Opens it from its message, then goes back to Messages (the pane is narrow here: the two take turns). */
async function openFromItsMessage(title: string): Promise<void> {
  await act(async () => { fireEvent.click(screen.getByText(title, { selector: 'p' })); });
  await act(async () => { fireEvent.click(screen.getByTestId('chat-tab-messages')); });
}

/** With one tab the list is a branch of the composer's "+"; beside several tabs it has its own button. */
async function openRecentWithKeyboard(): Promise<HTMLElement> {
  const own: HTMLElement | null = screen.queryByRole('button', { name: 'Recent documents and files' });
  if (own !== null) {
    own.focus();
    await act(async () => { fireEvent.keyDown(own, { key: 'Enter' }); });
  } else {
    await act(async () => { fireEvent.keyDown(screen.getByTestId('composer-add'), { key: 'Enter' }); });
    const branch: HTMLElement = await screen.findByRole('menuitem', { name: 'Recent in this chat' });
    branch.focus();
    await act(async () => { fireEvent.keyDown(branch, { key: 'Enter' }); });
  }
  return screen.findByTestId('chat-recent-menu');
}

describe('the Recent menu', () => {
  it('lists the document opened last first after signing out and back in, and reopens it', async () => {
    const clock: { now: number } = { now: 10_000 };
    const store: RecentStore = memoryRecentStore((): number => clock.now);
    await signIn(store);
    await openFromItsMessage('Budget');
    clock.now = 20_000;
    await openFromItsMessage('Launch plan');
    cleanup();

    await signIn(store);
    const menu: HTMLElement = await openRecentWithKeyboard();
    await waitFor(() => expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Launch plan'), expect.stringContaining('Budget'),
    ]));
    await act(async () => { fireEvent.click(within(menu).getAllByRole('menuitem')[0] as HTMLElement); });
    expect(screen.getByTestId('chat-tab-doc-cdoc-plan-1')).toHaveAttribute('aria-current', 'page');
  });

  it('lists a document the transcript names but nobody opened after the opened ones', async () => {
    const store: RecentStore = memoryRecentStore((): number => 5_000);
    await signIn(store);
    await openFromItsMessage('Launch plan');
    const menu: HTMLElement = await openRecentWithKeyboard();
    await waitFor(() => expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual([
      expect.stringContaining('Launch plan'), expect.stringContaining('Not opened yet'),
    ]));
  });

  it('is a 44px control with a name, and its open menu has no axe violations', async () => {
    await signIn(memoryRecentStore((): number => 1));
    const trigger: HTMLElement = screen.getByRole('button', { name: 'Add to the message' });
    expect(trigger.className).toMatch(/h-\[44px\]/);
    expect(trigger.className).toMatch(/w-\[44px\]/);
    const menu: HTMLElement = await openRecentWithKeyboard();
    // jsdom draws nothing, so contrast is the browser gate's (check:doc-dock); the rest is checked here.
    const result: axe.AxeResults = await axe.run(menu, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });

  it('is absent where the conversation keeps no recent list', async () => {
    const { transport } = fakeTransport(PEER);
    render(<ConfirmDialogProvider><ChatPane headerCarriesRecent={false} transport={transport} pause={null} header={() => <div />} titleBarNote={null} /></ConfirmDialogProvider>);
    await screen.findByText('see you');
    expect(screen.queryByRole('button', { name: 'Recent documents and files' })).toBeNull();
    fireEvent.keyDown(screen.getByTestId('composer-add'), { key: 'Enter' });
    expect(screen.queryByRole('menuitem', { name: 'Recent in this chat' })).toBeNull();
  });
});
