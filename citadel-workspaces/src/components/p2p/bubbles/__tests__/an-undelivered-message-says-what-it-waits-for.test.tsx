/**
 * "Not delivered yet, retrying" said nothing of why. While the agent is dialling the peer (its
 * supervisor reported the link down), an overdue message says what it waits for instead, and
 * goes back to the plain wording once the link is back.
 *
 * Control: make `awaitsLink` always answer false and the first and last cases fail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { BubbleFooter } from '../BubbleFooter';
import type { P2PMessage } from '@/lib/p2p';
import { NOT_DELIVERED_AFTER_MS, NOT_DELIVERED_LABEL, waitingForDeviceLabel } from '@/lib/chat/transport/delivery-wait';
import { clearLinkWaits, recordLinkWait } from '@/lib/agent-supervisor/link-wait';
import { SUPERVISOR_STATUS_EVENT } from '@/lib/agent-supervisor/status';
import { recordMemberNames, recordPeerUsernames } from '@/lib/member-names';
import { eventEmitter } from '@/lib/event-emitter';

const NOW: number = 1_790_000_000_000;

function overdue(): P2PMessage {
  return { id: 'm1', content: 'Sup?', sender_cid: 1n, recipient_cid: 2n, timestamp: NOW - 2 * NOT_DELIVERED_AFTER_MS, status: 'sent' } as unknown as P2PMessage;
}

function linkWait(waiting: boolean): void {
  act(() => {
    if (recordLinkWait({ cid: 1n, peerCid: 2n, waiting })) eventEmitter.emit(SUPERVISOR_STATUS_EVENT);
  });
}

describe('an overdue direct message while the agent dials its peer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    clearLinkWaits();
    vi.useRealTimers();
  });

  it('says it waits for the peer to connect', () => {
    linkWait(true);
    render(<BubbleFooter message={overdue()} />);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(waitingForDeviceLabel('the other person'));
  });

  it('keeps the plain wording when the link is up', () => {
    render(<BubbleFooter message={overdue()} />);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(NOT_DELIVERED_LABEL);
  });

  it('follows the link as the supervisor reports it', () => {
    render(<BubbleFooter message={overdue()} />);
    linkWait(true);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(waitingForDeviceLabel('the other person'));
    linkWait(false);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(NOT_DELIVERED_LABEL);
  });

  // Last: the names it records stay for the file. Live audit 2026-12-26: it said "mema1131's device" under a header reading "Audit Member".
  it('names the peer as the chat header does, not by username', () => {
    recordPeerUsernames([{ cid: 2n, username: 'ada0925' }]);
    recordMemberNames([{ id: 'ada0925', displayName: 'Ada Lovelace' }]);
    linkWait(true);
    render(<BubbleFooter message={overdue()} />);
    expect(screen.getByTestId('message-undelivered-note').textContent).toBe(waitingForDeviceLabel('Ada Lovelace'));
  });
});
