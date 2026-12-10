/**
 * Opening a document from the file manager (Recently opened, or a peer view's live documents)
 * goes to the chat it belongs to and opens it there: the chat's own document tab, by its document
 * id, which is the one live replica both peers edit. Never a copy in the file manager.
 *
 * The real lists, rows, destinations, request channel and chat pane run; the recent store's
 * LocalDB is held in memory and the transcript is a port (both I/O in the app).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import axe from 'axe-core';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { ChatPane } from '@/components/chat/pane/ChatPane';
import { fakeMessage, fakeTransport, type FakeOptions } from '@/lib/chat/transport/__tests__/doubles/fake-transport';
import { memoryRecentStore } from '@/lib/chat/recent/__tests__/doubles/memory-recent-store';
import { appChatOpenRequests } from '@/lib/chat/recent/chat-open-request';
import type { ChatTranscripts } from '@/lib/chat/recent/shared-documents';
import type { NamingMessage } from '@/lib/chat/recent/named-items';
import type { RecentStore } from '@/lib/chat/recent/recent-store';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';
import type { StoragePeer } from '../../storage-peers';
import { RecentlyOpened } from '../RecentlyOpened';
import { SharedLiveDocuments } from '../SharedLiveDocuments';

afterEach((): void => { cleanup(); clearAllDraftsForTests(); appChatOpenRequests.take('20'); });

const ME: bigint = 1n;
const BOB: StoragePeer = { cid: 20n, username: 'bob', displayName: 'Bob Example', isOnline: true, isConnected: true, connectionPath: null };

function Address(): JSX.Element {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{`${pathname}${search}`}</output>;
}

function inFileManager(view: JSX.Element): void {
  render(<MemoryRouter initialEntries={['/workspace?section=files&list=recent']}>{view}<Address /></MemoryRouter>);
}

const docMessage = (id: string, title: string, at: number): ChatMessage => ({
  ...fakeMessage(`m-${id}`, title, at, false), message_type: 'live_document', document_id: id, document_title: title,
});

const WITH_BOB: FakeOptions = {
  kind: 'peer', self: { cid: ME, username: 'me', displayName: 'You' }, counterpart: 'Bob Example',
  latest: { messages: [docMessage('cdoc-plan-1', 'Launch plan', 1_000), fakeMessage('m2', 'see you', 2_000, false)], older: null },
  stated: { markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: false, deliveryTicks: true },
  ports: { status: true, files: true, documents: true, settings: true, revise: true, reactions: true }, sendGate: 'allowed', recordsOnSend: true,
};

/** The chat with Bob, as the app keys it (lib/chat/recent/chat-place.ts): his CID. */
function chatWithBob(): void {
  const { transport } = fakeTransport(WITH_BOB);
  render(<ConfirmDialogProvider><ChatPane headerCarriesRecent={false} transport={{ ...transport, conversationKey: '20' }} pause={null} header={() => <div />} titleBarNote={null} /></ConfirmDialogProvider>);
}

/** The address is the chat's, and the chat, on arrival, shows that document in its own tab. */
async function expectOpenedInChat(): Promise<void> {
  expect(screen.getByTestId('address').textContent).toBe('/workspace?showP2P=true&p2pUser=bob&channel=20');
  cleanup();
  chatWithBob();
  expect(await screen.findByTestId('chat-tab-doc-cdoc-plan-1')).toHaveAttribute('aria-current', 'page');
}

describe('Recently opened', () => {
  it('names each document with its chat, and opens it in that chat', async () => {
    const store: RecentStore = memoryRecentStore((): number => Date.now() - 60_000);
    await store.forChat(ME, { kind: 'peer', cid: BOB.cid }).noteOpened({ kind: 'document', id: 'cdoc-plan-1', title: 'Launch plan' });
    inFileManager(<RecentlyOpened store={store} account={ME} peers={[BOB]} />);
    const row: HTMLElement = await screen.findByRole('button', { name: /Launch plan, in Bob Example/ });
    expect(row.textContent).toContain('Bob Example · Opened 1 minute ago');
    await act(async () => { fireEvent.click(row); });
    await expectOpenedInChat();
  });

  it('says a chat that is no longer listed, and offers nothing to open', async () => {
    const store: RecentStore = memoryRecentStore((): number => 5);
    await store.forChat(ME, { kind: 'peer', cid: 99n }).noteOpened({ kind: 'document', id: 'cdoc-gone', title: 'Old notes' });
    inFileManager(<RecentlyOpened store={store} account={ME} peers={[BOB]} />);
    expect(await screen.findByText(/A chat that is no longer listed/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Old notes/ })).toBeNull();
  });

  it('has no axe violations', async () => {
    const store: RecentStore = memoryRecentStore((): number => 5);
    await store.forChat(ME, { kind: 'peer', cid: BOB.cid }).noteOpened({ kind: 'file', id: 't-1', title: 'report.pdf' });
    inFileManager(<RecentlyOpened store={store} account={ME} peers={[BOB]} />);
    await screen.findByRole('button', { name: /report\.pdf/ });
    const result: axe.AxeResults = await axe.run(screen.getByTestId('fm-recent'), { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => v.id)).toEqual([]);
  });
});

describe('a peer view', () => {
  it('lists the live documents shared in the chat, and opens the chat’s document, not a copy', async () => {
    const transcripts: ChatTranscripts = {
      all: async (peerCid: bigint): Promise<readonly NamingMessage[]> => (peerCid === BOB.cid ? [{ timestamp: Date.now(), message_type: 'live_document', document_id: 'cdoc-plan-1', document_title: 'Launch plan' }] : []),
    };
    inFileManager(<SharedLiveDocuments transcripts={transcripts} peerCid={BOB.cid} peers={[BOB]} />);
    const row: HTMLElement = await screen.findByRole('button', { name: /Launch plan, in Bob Example/ });
    expect(row.textContent).toContain('Live');
    await act(async () => { fireEvent.click(row); });
    await expectOpenedInChat();
  });
});
