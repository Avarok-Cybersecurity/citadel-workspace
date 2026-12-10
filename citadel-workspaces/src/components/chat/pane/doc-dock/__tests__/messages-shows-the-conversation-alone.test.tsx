/**
 * Messages, chosen while a document is open, shows the conversation alone: the document closed and
 * the conversation no longer docked beside it. In every chat kind that opens documents, at a width
 * where the two would sit side by side (the case that kept the document on screen) and where they
 * take turns.
 *
 * The real pane, hooks and dock run over a recording transport. jsdom has no layout, so the dock is
 * given the width a browser would measure; the geometry itself is check:doc-dock's.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { ChatPane } from '../../ChatPane';
import { fakeMessage, fakeTransport, type FakeOptions } from '@/lib/chat/transport/__tests__/doubles/fake-transport';
import type { ChatKind, ChatMessage } from '@/lib/chat/transport/chat-transport';

afterEach((): void => { cleanup(); clearAllDraftsForTests(); vi.restoreAllMocks(); });

const WIDE: number = 1400;
const NARROW: number = 600;

const plan: ChatMessage = { ...fakeMessage('m-plan', 'Launch plan', 1_000, false), message_type: 'live_document', document_id: 'cdoc-plan-1', document_title: 'Launch plan' };

const options = (kind: ChatKind): FakeOptions => ({
  kind, self: { cid: 1n, username: 'me', displayName: 'You' }, counterpart: 'Bob',
  latest: { messages: [plan, fakeMessage('m2', 'see you', 2_000, false)], older: null },
  stated: { markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: kind === 'node', deliveryTicks: true },
  ports: { status: true, files: true, documents: true, settings: false, revise: true, reactions: true }, sendGate: 'allowed', recordsOnSend: true,
});

/** The width a browser would measure for the dock; jsdom measures every box as 0. */
function chatIsWide(width: number): void {
  const real: () => DOMRect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function measured(this: HTMLElement): DOMRect {
    return this.dataset.testid === 'doc-dock' ? new DOMRect(0, 0, width, 800) : real.call(this);
  });
}

async function openPlan(kind: ChatKind, width: number): Promise<HTMLElement> {
  chatIsWide(width);
  render(<ConfirmDialogProvider><ChatPane headerCarriesRecent={false} transport={fakeTransport(options(kind)).transport} pause={null} header={() => <div />} titleBarNote={null} /></ConfirmDialogProvider>);
  await screen.findByText('see you');
  await act(async () => { fireEvent.click(screen.getByText('Launch plan', { selector: 'p' })); });
  return screen.getByTestId('doc-dock');
}

describe.each<ChatKind>(['peer', 'node', 'scratchpad'])('Messages in a %s chat with a document open', (kind: ChatKind) => {
  it('shows the full conversation and closes the document where the two sat side by side', async () => {
    const dock: HTMLElement = await openPlan(kind, WIDE);
    expect(dock).toHaveAttribute('data-dock-view', 'docked');
    expect(screen.getByTestId('doc-dock-document')).toBeInTheDocument();

    await act(async () => { fireEvent.click(screen.getByTestId('chat-tab-messages')); });
    expect(dock).toHaveAttribute('data-dock-view', 'conversation');
    expect(screen.queryByTestId('doc-dock-document')).toBeNull();
    expect(screen.queryByTestId('doc-dock-fold')).toBeNull();
    expect(screen.getByTestId('doc-dock-conversation').style.width).toBe('');
    expect(screen.getByText('see you')).toBeVisible();
    // The document's tab stays, and choosing it brings the document back with the conversation docked.
    await act(async () => { fireEvent.click(screen.getByTestId('chat-tab-doc-cdoc-plan-1')); });
    expect(dock).toHaveAttribute('data-dock-view', 'docked');
  });

  it('shows the full conversation where the two take turns', async () => {
    const dock: HTMLElement = await openPlan(kind, NARROW);
    expect(dock).toHaveAttribute('data-dock-view', 'document');
    await act(async () => { fireEvent.click(screen.getByTestId('chat-tab-messages')); });
    expect(dock).toHaveAttribute('data-dock-view', 'conversation');
    expect(screen.queryByTestId('doc-dock-document')).toBeNull();
  });
});
