/**
 * A transfer that ends while the leader tab hands over still ends on screen.
 *
 * One browser has one socket to the agent, owned by the leader tab. When that tab closes, the
 * agent has no connection for this tab's session until the new leader opens one and claims it
 * (follower-session-claims.ts). The agent's tick task keeps running and resolves its route at
 * send time (tick_updater.rs, session_route.rs), so later ticks reach the new socket -- but a
 * TransferComplete sent in the gap goes to nobody ("File Transfer Status Tick dropped"), and the
 * bubble sat on "transferring" for good. The agent remembers how each stream ended
 * (held_transfers.rs); the page asked only at session start, which a handover is not.
 *
 * Real: the transfer service, its router, the held-transfer check and its answer parser, and the
 * instance channel's dispatch that puts the new leader's claim on this tab's bus. Mocked: the
 * socket to the agent (the question is recorded and its answer given as a frame, as the agent
 * would send it) and the tab's session lookup -- the I/O boundaries, as in
 * a-reload-picks-up-what-the-agent-holds.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, type Mock } from 'vitest';

vi.mock('@/lib/tab-context', () => ({
  getSelectedUser: async (): Promise<{ selectedCid: bigint }> => ({ selectedCid: 7n }),
}));

const sendMessage: Mock = vi.fn(async (_message: unknown): Promise<void> => undefined);
vi.mock('@/lib/websocket-service', () => ({
  websocketService: {
    sendMessage: (m: unknown): Promise<void> => sendMessage(m),
    sendRequest: async (): Promise<void> => undefined,
    sendP2PMessageReliable: async (): Promise<void> => undefined,
    canSendRequests: (): boolean => false,
  },
}));

import { eventEmitter } from '@/lib/event-emitter';
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';
import type { ChannelMessage } from '@/lib/multi-instance/channel-types';
import type { LeaderElectionState } from '@/lib/multi-instance/channel-leader-election';
import { scopedTransfersKey } from '../settings-key';
import type { FileTransfer } from '../types';
import type { FileTransferService } from '../service';

const ME: bigint = 7n;
const PEER: bigint = 42n;
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function moving(id: string, tickRequestId: string): Partial<FileTransfer> {
  return {
    id, fileName: `${id}.bin`, fileSize: 1_000, fileType: 'application/octet-stream', progress: 60,
    state: 'transferring', sender_cid: ME.toString(), recipient_cid: PEER.toString(), isIncoming: false,
    tickRequestId, createdAt: 1, updatedAt: 2,
  };
}

/** The HeldFileTransfers questions this tab sent, by request id. */
function questionsAsked(): string[] {
  return sendMessage.mock.calls
    .map((call: unknown[]) => (call[0] as { HeldFileTransfers?: { request_id: string; cid: bigint } }).HeldFileTransfers)
    .filter((q): q is { request_id: string; cid: bigint } => q !== undefined && q.cid === ME)
    .map((q: { request_id: string }): string => q.request_id);
}

/** The agent's answer: these streams ended while no page listened. */
function answer(requestId: string, finished: Array<{ request_id: string; complete: boolean }>): void {
  eventEmitter.emit('websocket-message', { HeldFileTransfersSuccess: { request_id: requestId, cid: ME, moving: [], finished, offers: [] } });
}

let service: FileTransferService;

beforeAll(async () => {
  service = (await import('../service')).fileTransferService;
  await service.initialize();
  localStorage.setItem(scopedTransfersKey(), JSON.stringify({
    'sent-in-the-gap': moving('sent-in-the-gap', 'req-a'),
    'failed-in-the-gap': moving('failed-in-the-gap', 'req-b'),
  }));
  eventEmitter.emit('instance:cid-changed', { cid: ME });
  await settle();
});

beforeEach(() => { sendMessage.mockClear(); });

describe('a leader handover', () => {
  it("of another session's tab asks nothing for this session", async () => {
    eventEmitter.emit<ClaimedEvent>(SESSION_CLAIMED, { cid: ME + 1n, relayed: true });
    await settle();
    expect(questionsAsked()).toEqual([]);
  });

  it('that claims this tab\'s session asks the agent how its streams ended, and ends them on screen', async () => {
    expect(service.getTransfer('sent-in-the-gap')?.state).toBe('transferring');
    const { dispatchChannelMessage }: typeof import('@/lib/multi-instance/channel-message-dispatch') = await import('@/lib/multi-instance/channel-message-dispatch');
    const claim: ChannelMessage = { type: 'session-claimed', targetInstanceId: '*', senderInstanceId: 'new-leader', timestamp: 0, payload: { cid: ME } };
    dispatchChannelMessage(claim, {} as LeaderElectionState, () => {});
    await settle();

    const asked: string[] = questionsAsked();
    expect(asked, 'the claim on the new socket must prompt the question').toHaveLength(1);
    answer(asked[0], [{ request_id: 'req-a', complete: true }, { request_id: 'req-b', complete: false }]);
    await settle();

    expect(service.getTransfer('sent-in-the-gap')).toMatchObject({ state: 'complete', progress: 100 });
    expect(service.getTransfer('failed-in-the-gap')).toMatchObject({ state: 'error', resendable: true });
  });
});
