/**
 * The owner's "Sup?" sat on one tick for three days labelled "Sent to server", which read as
 * done. A direct message the peer has not receipted now says so once its receipt is overdue,
 * on the bubble itself and in its details, and the change happens on the clock with no other
 * re-render.
 *
 * Control: make `useClockPast` always answer false and the second and third cases fail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { BubbleFooter } from '../BubbleFooter';
import type { P2PMessage } from '@/lib/p2p';
import { NOT_DELIVERED_AFTER_MS, NOT_DELIVERED_LABEL, SENT_LABEL } from '@/lib/chat/transport/delivery-wait';

const NOW: number = 1_790_000_000_000;

function sent(at: number): P2PMessage {
  return { id: 'm1', content: 'Sup?', sender_cid: 1n, recipient_cid: 2n, timestamp: at, status: 'sent' } as unknown as P2PMessage;
}

describe('a direct message without its receipt', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads as on its way while its receipt could still come', () => {
    render(<BubbleFooter message={sent(NOW)} isOwn />);
    expect(screen.getByRole('button', { name: `${SENT_LABEL}. Show details` })).toBeTruthy();
    expect(screen.queryByTestId('message-undelivered-note')).toBeNull();
  });

  it('says it has not arrived once the receipt is overdue, without another render', () => {
    render(<BubbleFooter message={sent(NOW)} isOwn />);
    act(() => {
      vi.advanceTimersByTime(NOT_DELIVERED_AFTER_MS);
    });
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(NOT_DELIVERED_LABEL);
    expect(screen.getByRole('button', { name: `${NOT_DELIVERED_LABEL}. Show details` })).toBeTruthy();
  });

  it('says so at once for a message that was already old when the chat opened', () => {
    render(<BubbleFooter message={sent(NOW - 3 * 24 * 60 * 60 * 1000)} isOwn />);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(NOT_DELIVERED_LABEL);
  });

  it('drops the note when the receipt arrives', () => {
    const old: P2PMessage = sent(NOW - 2 * NOT_DELIVERED_AFTER_MS);
    const { rerender } = render(<BubbleFooter message={old} isOwn />);
    rerender(<BubbleFooter message={{ ...old, status: 'delivered' } as P2PMessage} isOwn />);
    expect(screen.queryByTestId('message-undelivered-note')).toBeNull();
  });
});
