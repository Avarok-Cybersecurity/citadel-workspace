/**
 * Each place that shows a message's text, over the real component: the bubbles, the composer's
 * preview, a quoted reply and the strip above the composer. Each had its own rendering, so a fix
 * to one (a map of elements, a safe anchor) left the others as they were.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MessageBubble } from '@/components/p2p/bubbles/MessageBubble';
import { ComposeContextBanner } from '@/components/p2p/ComposeContextBanner';
import { MessageInput } from '@/components/chat/pane/MessageInput';
import { quoteP2PReply, type QuotedMessage } from '../../reply-quote';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';
import type { MessageType } from '@/types/message-protocol';

const TYPED: string = '**url**=https://example.com/\n**user**=abc';

function message(id: string, message_type: MessageType, extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, content: TYPED, sender_cid: 2n, recipient_cid: 1n, timestamp: 1_700_000_000_000, index: 0, status: 'delivered',
    message_type, author: { own: false, name: 'Ada', username: 'ada' }, ...extra,
  } as unknown as ChatMessage;
}

function bubble(m: ChatMessage, isOwn: boolean, quoted: QuotedMessage | null = null): HTMLElement {
  render(<MemoryRouter><MessageBubble message={m} isOwn={isOwn} quoted={quoted} /></MemoryRouter>);
  return screen.getByTestId('message-bubble');
}

describe.each([true, false])('a bubble (own: %s)', (isOwn) => {
  it.each<MessageType>(['markdown', 'text'])('links the address in a %s message', (type) => {
    const link: HTMLElement = within(bubble(message('m', type), isOwn)).getByRole('link');
    expect(link).toHaveAttribute('href', 'https://example.com/');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('breaks a markdown message where it was broken', () => {
    expect(bubble(message('m', 'markdown'), isOwn).querySelectorAll('br')).toHaveLength(1);
  });
});

it('colours an own message that failed as the pale bubble it is drawn in', () => {
  const failed: HTMLElement = bubble(message('m', 'markdown', { status: 'failed' }), true);
  expect(failed.querySelector('.chat-text')).toHaveAttribute('data-tone', 'peer');
});

it('previews in the composer what the bubble will show', () => {
  const nothing: () => void = vi.fn();
  render(
    <MemoryRouter>
      <MessageInput
        features={{ markdown: true, documents: true, files: true }} testId="composer" inputMessage={TYPED} messageType="markdown" recent={null} recipient="Ada"
        showMarkdownPreview paused={false} isSending={false} awaitingAcceptFrom={null} stagedFiles={[]} fileDestination={null} destinationEndToEnd={false}
        onInputChange={nothing} onInputFocus={nothing} onInputBlur={nothing} onSubmit={nothing} onFileClick={nothing} onUnstageFile={nothing} linkCard={null} onRemoveLinkCard={nothing}
        onFormat={nothing} onTogglePreview={nothing} onMessageTypeChange={nothing}
      />
    </MemoryRouter>,
  );
  const preview: HTMLElement = screen.getByTestId('markdown-preview');
  expect(within(preview).getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
  expect(preview.querySelectorAll('br')).toHaveLength(1);
});

describe('one line of a message', () => {
  it('in a quoted reply, is its words without the marks, and no link inside the button', () => {
    const original: ChatMessage = message('o', 'markdown');
    const quoted: QuotedMessage | null = quoteP2PReply('o', new Map([['o', original]]), (m) => m.author.name);
    bubble(message('r', 'text', { reply_to: 'o', content: 'ok' }), false, quoted);
    const quote: HTMLElement = screen.getByTestId('reply-quote');
    expect(quote).toHaveTextContent('url=https://example.com/ user=abc');
    expect(within(quote).queryByRole('link')).toBeNull();
  });

  it('in a quoted reply to plain text, is the text as typed', () => {
    const original: ChatMessage = message('o', 'text', { content: '2 **** 3\nnext' });
    const quoted: QuotedMessage | null = quoteP2PReply('o', new Map([['o', original]]), (m) => m.author.name);
    bubble(message('r', 'text', { reply_to: 'o', content: 'ok' }), false, quoted);
    expect(screen.getByTestId('reply-quote')).toHaveTextContent('2 **** 3 next');
  });

  it('above the composer, is its words without the marks', () => {
    render(<ComposeContextBanner replyingTo={null} editingMessage={message('m', 'markdown')} onCancel={vi.fn()} />);
    expect(screen.getByTestId('compose-editing-banner')).toHaveTextContent('url=https://example.com/ user=abc');
  });
});
