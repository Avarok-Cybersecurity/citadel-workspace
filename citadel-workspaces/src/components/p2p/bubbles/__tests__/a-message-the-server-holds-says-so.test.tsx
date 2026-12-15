/**
 * A direct message the server holds for the peer's device says so (owner, 2026-12-14: a message
 * from the day before still read "Waiting for fbraun's device to connect", single tick, with no
 * sign that anything but the sender's own device had it).
 *
 * The agent deposits a message in the peer's device mailbox when no live link reaches the device,
 * and marks it `held_by_server`; the server delivers it when that device signs in.
 *
 * Control: drop the `held_by_server` branch in MessageStatusDetails.tsx's messageStatusLabel and
 * the first two cases fail (the bubble says it waits for the device, or that it was sent).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { BubbleFooter } from '../BubbleFooter';
import type { P2PMessage } from '@/lib/p2p';
import { heldByServerLabel, NOT_DELIVERED_AFTER_MS, SENT_LABEL } from '@/lib/chat/transport/delivery-wait';
import { clearLinkWaits, recordLinkWait } from '@/lib/agent-supervisor/link-wait';
import { SUPERVISOR_STATUS_EVENT } from '@/lib/agent-supervisor/status';
import { eventEmitter } from '@/lib/event-emitter';

const NOW: number = 1_790_000_000_000;

function message(over: Partial<P2PMessage>): P2PMessage {
  return { id: 'm1', content: 'test', sender_cid: 1n, recipient_cid: 2n, timestamp: NOW - 2 * NOT_DELIVERED_AFTER_MS, status: 'sent', ...over } as unknown as P2PMessage;
}

describe('a direct message the server holds for the peer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    clearLinkWaits();
    vi.useRealTimers();
  });

  it('says the server holds it, not that it waits for the device, while the agent dials the peer', () => {
    act(() => { if (recordLinkWait({ cid: 1n, peerCid: 2n, waiting: true })) eventEmitter.emit(SUPERVISOR_STATUS_EVENT); });
    render(<BubbleFooter message={message({ held_by_server: true })} />);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(heldByServerLabel('the other person'));
  });

  it('says so from the moment it is held, before the receipt is overdue', () => {
    render(<BubbleFooter message={message({ held_by_server: true, timestamp: NOW })} />);
    expect(screen.getByTestId('message-status-sent').closest('button')?.getAttribute('aria-label') ?? '').toContain(heldByServerLabel('the other person'));
  });

  it('a message the server does not hold keeps the plain wording (control: the flag decides)', () => {
    render(<BubbleFooter message={message({ timestamp: NOW })} />);
    expect(screen.getByTestId('message-status-sent').closest('button')?.getAttribute('aria-label') ?? '').toContain(SENT_LABEL);
  });

  it('once delivered, it says delivered', () => {
    render(<BubbleFooter message={message({ held_by_server: true, status: 'delivered' })} />);
    expect(screen.queryByTestId('message-undelivered-note')).toBeNull();
  });
});
