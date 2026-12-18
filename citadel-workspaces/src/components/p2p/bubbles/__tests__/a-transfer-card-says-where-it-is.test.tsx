/**
 * A file card says where its transfer is, one state at a time, and never two things that
 * contradict each other. Seen live: a 6.9 MB download read 0% for most of its time and then
 * "Downloaded", with "Click to download" under it.
 *
 * The card's view (state, progress, reason) is what useTransferView reads from the transfer
 * service, a singleton the agent's socket feeds. It is replaced here, so that each state can be
 * set directly: the card's state machine is view to copy, and how the service derives the view is
 * covered by a-transfer-bubble-tells-the-truth. The agent socket and the tab's session lookup,
 * which the card's picture and resend controls reach, are mocked as in the card's other tests.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import type { TransferView } from '@/lib/file-transfer/transfer-view';
import type { FileTransferState } from '@/types/messaging-layer';
import type { P2PMessage } from '@/lib/p2p';

vi.mock('@/lib/tab-context', () => ({
  getSelectedUser: async (): Promise<{ selectedCid: bigint }> => ({ selectedCid: 7n }),
}));
vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendRequest: async (): Promise<void> => undefined,
    sendP2PMessageReliable: async (): Promise<void> => undefined,
    canSendRequests: (): boolean => false,
  },
}));
let view: TransferView;
vi.mock('../../hooks/useTransferView', () => ({ useTransferView: (): TransferView => view }));

import { FileTransferBubble } from '../FileTransferBubble';

afterEach(cleanup);

const entry: P2PMessage = {
  id: 'msg-t1', content: 'File transfer: report.pdf', sender_cid: 42n, recipient_cid: 7n,
  timestamp: 1, status: 'delivered', message_type: 'file_transfer', transfer_id: 't1',
  file_name: 'report.pdf', file_size: 6_900_000, transfer_mode: 'p2p', transfer_state: 'pending',
} as P2PMessage;

interface Expected {
  state: FileTransferState;
  progress: number;
  reason?: string;
  says: string;
  bar: number | null;
  buttons: string[];
}

function card(isOwn: boolean, expected: Expected): void {
  view = { state: expected.state, progress: expected.progress, reason: expected.reason, resuming: false, resendable: false };
  render(<FileTransferBubble message={entry} isOwn={isOwn} onAccept={(): void => undefined} onDecline={(): void => undefined} onCancel={(): void => undefined} onOpen={(): void => undefined} />);
  expect(screen.getByTestId('file-transfer-bubble')).toHaveAttribute('data-transfer-state', expected.state);
  expect(screen.getByText(expected.says)).toBeInTheDocument();
  const bar: HTMLElement | null = screen.queryByRole('progressbar');
  if (expected.bar === null) expect(bar, `"${expected.says}" showed a progress bar`).toBeNull();
  else expect(bar).toHaveAttribute('aria-valuenow', String(expected.bar));
  for (const name of expected.buttons) expect(screen.getByRole('button', { name })).toBeInTheDocument();
  expect(screen.queryByText(/(^|\D)0%/), 'a bar stuck at 0% stood in for "starting"').toBeNull();
}

const RECEIVED: Array<[string, Expected]> = [
  ['waiting', { state: 'pending', progress: 0, says: 'wants to send you a file', bar: null, buttons: ['Accept', 'Decline'] }],
  ['starting', { state: 'transferring', progress: 0, says: 'Starting download…', bar: null, buttons: [] }],
  ['in progress', { state: 'transferring', progress: 40, says: 'Downloading...', bar: 40, buttons: [] }],
  ['done', { state: 'complete', progress: 100, says: 'Downloaded', bar: null, buttons: [] }],
  ['failed', { state: 'error', progress: 40, reason: 'the sender went offline', says: 'Transfer failed: the sender went offline', bar: null, buttons: [] }],
];

const SENT: Array<[string, Expected]> = [
  ['waiting', { state: 'pending', progress: 0, says: 'Waiting for acceptance...', bar: null, buttons: ['Cancel send'] }],
  ['preparing', { state: 'preparing', progress: 30, says: 'Preparing to send...', bar: 30, buttons: ['Cancel send'] }],
  ['starting', { state: 'transferring', progress: 0, says: 'Starting to send…', bar: null, buttons: [] }],
  ['in progress', { state: 'transferring', progress: 60, says: 'Sending...', bar: 60, buttons: [] }],
  ['done', { state: 'complete', progress: 100, says: 'Sent successfully', bar: null, buttons: [] }],
  ['failed', { state: 'error', progress: 60, reason: 'the link dropped', says: 'Transfer failed: the link dropped', bar: null, buttons: [] }],
];

describe('a received file card', () => {
  it.each(RECEIVED)('says so when %s', (_name: string, expected: Expected) => card(false, expected));

  it('offers to save a copy of a finished download, never to download it', () => {
    card(false, RECEIVED[3][1]);
    expect(screen.getByText('Click to save a copy')).toBeInTheDocument();
    expect(screen.queryByText(/click to download/i)).toBeNull();
  });

  it('says nothing of opening or saving before the download is done', () => {
    for (const [, expected] of RECEIVED.filter(([name]: [string, Expected]) => name !== 'done')) {
      card(false, expected);
      expect(screen.queryByText(/^Click to /), `"${expected.says}" offered a click`).toBeNull();
      cleanup();
    }
  });
});

describe('a sent file card', () => {
  it.each(SENT)('says so when %s', (_name: string, expected: Expected) => card(true, expected));
});
