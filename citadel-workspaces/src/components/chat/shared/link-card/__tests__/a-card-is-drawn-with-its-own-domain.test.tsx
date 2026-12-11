/** The card in a real message bubble, and above the real message box. */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { MessageBubble } from '@/components/p2p/bubbles/MessageBubble';
import { LinkCardToSend } from '../LinkCardView';
import { placeCard, readLinkCard, type LinkCard } from '@/lib/chat/link-card/link-card';
import { ADDRESS, JPEG, wire } from '@/lib/chat/link-card/__tests__/doubles';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';

function bubble(content: string, link_preview: unknown, isOwn: boolean): void {
  const message: ChatMessage = {
    id: 'm', content, sender_cid: 2n, recipient_cid: 1n, timestamp: 1_700_000_000_000, index: 0, status: 'delivered',
    message_type: 'markdown', author: { own: isOwn, name: 'Ada', username: 'ada' }, link_preview,
  } as unknown as ChatMessage;
  render(<MemoryRouter><MessageBubble message={message} isOwn={isOwn} quoted={null} /></MemoryRouter>);
}

describe.each([true, false])('a message with a card (own: %s)', (isOwn) => {
  it('is one link to the page, severed from this one, with its picture from the message itself', () => {
    bubble(`**see** ${ADDRESS}`, wire(), isOwn);
    expect(screen.getByTestId('message-bubble').querySelector('.chat-text')?.parentElement).toHaveTextContent(/^see https:\/\/example\.com\/aexample\.comA pageExample/);
    const link: HTMLElement = within(screen.getByTestId('link-card')).getByRole('link');
    expect(link).toHaveAttribute('href', ADDRESS);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link).toHaveTextContent('example.comA pageExample');
    expect(link.querySelector('img')).toHaveAttribute('src', `data:image/jpeg;base64,${JPEG}`);
  });

  it('shows no card for a page its text does not name', () => {
    bubble('https://other.example/', wire(), isOwn);
    expect(screen.queryByTestId('link-card')).toBeNull();
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://other.example/');
  });
});

it('above the message box it can be taken off, and is not a link to leave by', () => {
  const onRemove: Mock = vi.fn();
  render(<LinkCardToSend {...placeCard(readLinkCard(wire()) as LinkCard, ADDRESS)} onRemove={onRemove} />);
  expect(screen.queryByRole('link')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the preview of example.com' }));
  expect(onRemove).toHaveBeenCalledOnce();
});
