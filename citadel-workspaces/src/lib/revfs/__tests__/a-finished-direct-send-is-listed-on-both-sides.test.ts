/**
 * A file sent directly in chat (the Citadel FileTransfer behind the plain Send, the composer's
 * staged files and a drop) is listed in the file manager: under Sent Files for the sender and
 * Received Files for the recipient.
 *
 * chat-transfers-fill-sent-and-received emits COMPLETED by hand. This drives the transfer's REAL
 * terminal handlers instead -- the stream's verdict (handleProtocolComplete) on each side and the
 * peer's word (handlePeerComplete) for a sender whose own last tick went to no page -- into a real
 * RevfsService, so a terminal path that stopped emitting, or emitted before the state was
 * 'complete', fails here.
 *
 * Mocks, each at an I/O boundary: RevfsIO (createTestService; no OPFS or network) and the
 * transfer IO's executeIntent (the "send-complete" signal to the peer, a network write).
 */
import { describe, it, expect, vi } from 'vitest';
import { handleProtocolComplete } from '@/lib/file-transfer/protocol-transfer-events';
import { handlePeerComplete } from '@/lib/file-transfer/peer-signals';
import { FileTransferState } from '@/lib/file-transfer/state';
import type { FileTransfer } from '@/lib/file-transfer/types';
import type { FileTransferIO } from '@/lib/file-transfer/io';
import type { P2PTransferDeps } from '@/lib/file-transfer/p2p-transfers';
import { MessagingLayerType } from '@/types/messaging-layer';
import { RECEIVED_FILES_DIR, RevfsFileState, SENT_FILES_DIR, type RevfsNode } from '@/types/revfs-types';
import { findNode } from '../tree-operations';
import type { RevfsService } from '../revfs-service';
import { ALICE, BOB, createTestService, defaultIntentHandler } from './revfs-service-test-helpers';

/** One device's transfer plane: its own records, with only the network write stubbed. */
function device(): P2PTransferDeps {
  const io: FileTransferIO = { executeIntent: vi.fn(async (): Promise<null> => null) } as unknown as FileTransferIO;
  return { state: new FileTransferState(), io, emitStateChange: (): void => undefined, saveTransfer: async (): Promise<void> => undefined };
}

function inFlight(id: string, isIncoming: boolean): FileTransfer {
  return {
    id, fileName: `${id}.pdf`, fileSize: 2048, fileType: 'application/pdf', state: 'transferring', progress: 50,
    sender_cid: ALICE.toString(), recipient_cid: BOB.toString(), createdAt: 1, updatedAt: 2, isIncoming,
  };
}

async function settle(): Promise<void> {
  for (let i: number = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 0));
}

async function listed(service: RevfsService, me: bigint, peer: bigint, dir: string, id: string): Promise<RevfsNode[]> {
  const tree: RevfsNode = await service.getTree(me, peer);
  return (findNode(tree, dir)?.children ?? []).filter((n: RevfsNode): boolean => n.fileMetadata?.fileId === id);
}

describe('a finished direct send is listed in the file manager on both sides', () => {
  it('the stream\'s verdict lists it under Sent Files for the sender and Received Files for the recipient', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    const alice: P2PTransferDeps = device();
    const bob: P2PTransferDeps = device();
    alice.state.setTransfer(inFlight('direct-1', false));
    bob.state.setTransfer(inFlight('direct-1', true));

    await handleProtocolComplete(alice, { transferId: 'direct-1', cid: ALICE, peerCid: BOB, direction: 'outgoing', success: true });
    await handleProtocolComplete(bob, { transferId: 'direct-1', cid: BOB, peerCid: ALICE, direction: 'incoming', success: true, downloadPath: '/data/direct-1.pdf' });
    await settle();

    const sent: RevfsNode[] = await listed(service, ALICE, BOB, SENT_FILES_DIR, 'direct-1');
    expect(sent).toHaveLength(1);
    expect(sent[0].fileState).toBe(RevfsFileState.Sent);
    expect(sent[0].fileMetadata?.fileName).toBe('direct-1.pdf');

    const received: RevfsNode[] = await listed(service, BOB, ALICE, RECEIVED_FILES_DIR, 'direct-1');
    expect(received).toHaveLength(1);
    expect(received[0].fileState).toBe(RevfsFileState.Received);
    expect(received[0].fileMetadata?.uploadedByCid).toBe(ALICE);
    // Neither side's record lands in the other folder.
    expect(await listed(service, ALICE, BOB, RECEIVED_FILES_DIR, 'direct-1')).toHaveLength(0);
    expect(await listed(service, BOB, ALICE, SENT_FILES_DIR, 'direct-1')).toHaveLength(0);
  });

  it('a sender that only hears the recipient\'s word still lists it under Sent Files', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    const alice: P2PTransferDeps = device();
    alice.state.setTransfer(inFlight('direct-2', false));

    await handlePeerComplete(alice, { type: MessagingLayerType.FileTransferComplete, transfer_id: 'direct-2', success: true, timestamp: 3 });
    await settle();

    expect(await listed(service, ALICE, BOB, SENT_FILES_DIR, 'direct-2')).toHaveLength(1);
  });

  it('a failed send is listed nowhere', async () => {
    const service: RevfsService = createTestService(defaultIntentHandler());
    const alice: P2PTransferDeps = device();
    alice.state.setTransfer(inFlight('direct-3', false));

    await handleProtocolComplete(alice, { transferId: 'direct-3', cid: ALICE, peerCid: BOB, direction: 'outgoing', success: false, errorMessage: 'peer gone' });
    await settle();

    expect(await listed(service, ALICE, BOB, SENT_FILES_DIR, 'direct-3')).toHaveLength(0);
  });
});
