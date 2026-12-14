/**
 * A direct chat opened before the tab knows who is reading it (a reload or a link straight to the
 * chat: the tab identity lands after the first render) showed the reader's own messages as the
 * other person's, and kept showing them so (owner, 2026-12-14).
 *
 * Mine or theirs is stamped on each message by the transport, from its reader (peer-history.ts
 * `peerAuthor`): with no reader yet, every message is the peer's. P2PChat builds a new transport
 * when the reader lands, and the pane loaded it again, but merged the reload under what it already
 * held, the older copy winning by id: the stale "theirs" stamps survived the reader's arrival.
 *
 * Here the real stamping and the real pane: a transport with no reader, then the one P2PChat makes
 * once the reader's CID is known.
 * Control: drop the reader key on ConversationPane in ChatPane.tsx and the first case fails.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { clearAllDraftsForTests } from '@/lib/chat/draft-store';
import { ChatPane } from '../ChatPane';
import { fakeTransport, fakeMessage, type FakeOptions } from '@/lib/chat/transport/__tests__/doubles/fake-transport';
import { authored } from '@/lib/chat/transport/peer-history';
import type { ChatSelf, ChatTransport } from '@/lib/chat/transport/chat-transport';
import type { ChatPeer } from '@/lib/chat/chat-peer';
import type { P2PMessage } from '@/lib/p2p/p2p-types';

afterEach((): void => { cleanup(); clearAllDraftsForTests(); });

const ME: ChatSelf = { cid: 1n, username: 'me', displayName: 'You' };
const BOB: ChatPeer = { cid: 2n, name: 'Bob', username: 'bob' };
// What the agent stores: sender 1n is the reader, 2n is Bob.
const STORED: readonly P2PMessage[] = [fakeMessage('mine', 'sent by me', 1_700_000_000_000, true), fakeMessage('theirs', 'sent by Bob', 1_700_000_001_000, false)]
  .map((m): P2PMessage => ({ ...m, sender_cid: m.sender_cid ?? 0n, recipient_cid: m.recipient_cid ?? 0n }));

function transportFor(self: ChatSelf | null): ChatTransport {
  const options: FakeOptions = {
    kind: 'peer', self, counterpart: 'Bob',
    latest: { messages: STORED.map((m: P2PMessage) => authored(m, self, BOB)), older: null },
    stated: { markdown: true, readReceipts: true, securityLevel: true, retention: true, optimistic: true, namesSenders: false, deliveryTicks: true },
    ports: { status: true, files: true, documents: true, settings: true, revise: true, reactions: true }, sendGate: 'allowed', recordsOnSend: true,
  };
  return fakeTransport(options).transport;
}

const pane = (transport: ChatTransport): JSX.Element => (
  <ConfirmDialogProvider>
    <ChatPane apps={null} transport={transport} pause={null} header={(): null => null} titleBarNote={null} />
  </ConfirmDialogProvider>
);

/** Whether the bubble holding `text` is drawn as the reader's own (on the right). */
function drawnAsMine(text: string): boolean {
  return screen.getByText(text).closest('.flex-row-reverse') !== null;
}

describe('a direct chat opened before the reader is known', () => {
  it('draws the reader’s messages as their own once the reader lands', async () => {
    const { rerender } = render(pane(transportFor(null)));
    await screen.findByText('sent by me');
    expect(drawnAsMine('sent by me')).toBe(false); // no reader yet: nothing can be "mine"

    rerender(pane(transportFor(ME)));
    await waitFor(() => expect(drawnAsMine('sent by me')).toBe(true));
    expect(drawnAsMine('sent by Bob')).toBe(false);
  });

  it('a chat whose reader was known from the start draws them so at once (control)', async () => {
    render(pane(transportFor(ME)));
    await screen.findByText('sent by me');
    expect(drawnAsMine('sent by me')).toBe(true);
    expect(drawnAsMine('sent by Bob')).toBe(false);
  });
});
