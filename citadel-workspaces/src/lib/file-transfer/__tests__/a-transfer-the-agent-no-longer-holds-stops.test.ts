/**
 * A transfer the agent no longer holds does not stay on "transferring…" for ever.
 *
 * Owner report (2026-12-06): after an agent restart, file transfers sat on
 * "transferring…" for good. The page reattaches to a moving transfer by the request
 * id its ticks carry (reload-recovery.ts), which is right while the agent still runs
 * it; a restarted agent runs nothing, and no tick, failure or completion can come.
 * Now the page asks the agent which transfers it holds and believes the answer
 * (agent-held.ts). A failed question changes nothing.
 *
 * Real: the decision, the answer parser, the sync and the transfer store. Doubled:
 * the question to the agent (its answer is given), the clock and persistence.
 */
import { describe, it, expect } from 'vitest';
import {
  heldTransfersAnswer, reconcileWithAgent, STOPPED_OFFER_REASON, STOPPED_RECEPTION_REASON, STOPPED_SEND_REASON,
  type HeldAnswer, type HeldTransfers,
} from '../agent-held';
import { checkHeldTransfers, type HeldSyncDeps } from '../agent-held-sync';
import { FileTransferState } from '../state';
import { transferView } from '../transfer-view';
import type { FileTransfer } from '../types';

const ME: bigint = 7n;
const ASKED: number = 1_000;
const NOW: number = 2_000;

function transfer(id: string, over: Partial<FileTransfer>): FileTransfer {
  const outgoing: boolean = over.isIncoming !== true;
  return {
    id, fileName: `${id}.jpg`, fileSize: 10, fileType: 'image/jpeg', progress: 40, state: 'transferring',
    sender_cid: outgoing ? '7' : '42', recipient_cid: outgoing ? '42' : '7', isIncoming: false,
    createdAt: 1, updatedAt: 500, tickRequestId: `req-${id}`, resuming: true, ...over,
  };
}

const NOTHING: HeldTransfers = { moving: new Set<string>(), finished: new Map<string, boolean>(), offers: new Set<string>() };

describe('what the agent does not hold', () => {
  it('ends a send without kept bytes, offering to send it again', () => {
    const next: FileTransfer | null = reconcileWithAgent(transfer('s', {}), NOTHING, ASKED, NOW);
    expect(next).toMatchObject({ state: 'error', errorMessage: STOPPED_SEND_REASON, resendable: true, resuming: false });
    expect(transferView({}, next ?? undefined, false, 'sent')).toMatchObject({ resuming: false, resendable: true });
  });

  it('sends again by itself a send whose bytes were kept', () => {
    const next: FileTransfer | null = reconcileWithAgent(transfer('k', { bytesKept: true }), NOTHING, ASKED, NOW);
    expect(next).toMatchObject({ state: 'queued', resuming: true, progress: 0 });
    expect(next?.tickRequestId, 'the dead stream id would catch the new stream\'s ticks').toBeUndefined();
  });

  it('ends a download and drops the path of a file that never finished', () => {
    const next: FileTransfer | null = reconcileWithAgent(transfer('r', { isIncoming: true, downloadPath: '/x' }), NOTHING, ASKED, NOW);
    expect(next).toMatchObject({ state: 'error', errorMessage: STOPPED_RECEPTION_REASON });
    expect(next?.downloadPath).toBeUndefined();
    expect(transferView({}, next ?? undefined, false, 'received').resendable).toBe(false);
  });

  it('expires an offer that can no longer be answered', () => {
    const offer: FileTransfer = transfer('o', { isIncoming: true, state: 'pending', objectId: '555', tickRequestId: undefined });
    expect(reconcileWithAgent(offer, NOTHING, ASKED, NOW)).toMatchObject({ state: 'expired', errorMessage: STOPPED_OFFER_REASON });
  });
});

describe('what the agent holds or finished', () => {
  it('leaves a moving stream and a waiting offer alone', () => {
    const held: HeldTransfers = { ...NOTHING, moving: new Set<string>(['req-s']), offers: new Set<string>(['555']) };
    expect(reconcileWithAgent(transfer('s', {}), held, ASKED, NOW)).toBeNull();
    const offer: FileTransfer = transfer('o', { isIncoming: true, state: 'pending', objectId: '555', tickRequestId: undefined });
    expect(reconcileWithAgent(offer, held, ASKED, NOW)).toBeNull();
  });

  it('completes a stream whose last tick went to no page, and ends one that did not complete', () => {
    const held: HeldTransfers = { ...NOTHING, finished: new Map<string, boolean>([['req-a', true], ['req-b', false]]) };
    expect(reconcileWithAgent(transfer('a', {}), held, ASKED, NOW)).toMatchObject({ state: 'complete', progress: 100 });
    expect(reconcileWithAgent(transfer('b', {}), held, ASKED, NOW)).toMatchObject({ state: 'error', resendable: true });
  });

  it('leaves alone a transfer that changed after the question was asked', () => {
    expect(reconcileWithAgent(transfer('late', { updatedAt: ASKED + 1 }), NOTHING, ASKED, NOW)).toBeNull();
  });

  it('leaves alone what the agent never held: held sends and finished history', () => {
    expect(reconcileWithAgent(transfer('q', { state: 'queued' }), NOTHING, ASKED, NOW)).toBeNull();
    expect(reconcileWithAgent(transfer('c', { state: 'complete' }), NOTHING, ASKED, NOW)).toBeNull();
  });
});

describe('the answer', () => {
  it('is read only for its own request, and a malformed one is a failure', () => {
    const ok: unknown = { HeldFileTransfersSuccess: { request_id: 'q1', cid: ME, moving: ['a'], finished: [{ request_id: 'b', complete: true }], offers: [555n] } };
    const read: HeldAnswer | null = heldTransfersAnswer(ok, 'q1');
    expect(read?.kind).toBe('held');
    if (read?.kind !== 'held') throw new Error('not read as held');
    expect([...read.held.moving]).toEqual(['a']);
    expect([...read.held.finished]).toEqual([['b', true]]);
    expect([...read.held.offers]).toEqual(['555']);
    expect(heldTransfersAnswer(ok, 'other')).toBeNull();
    expect(heldTransfersAnswer({ HeldFileTransfersSuccess: { request_id: 'q1', moving: 'a' } }, 'q1')?.kind).toBe('failed');
  });
});

function sync(answer: HeldAnswer, transfers: FileTransfer[]): { deps: HeldSyncDeps; state: FileTransferState; saved: FileTransfer[] } {
  const state: FileTransferState = new FileTransferState();
  transfers.forEach((t: FileTransfer): void => state.setTransfer(t));
  const saved: FileTransfer[] = [];
  const deps: HeldSyncDeps = {
    state, currentCid: async (): Promise<bigint> => ME, ask: async (): Promise<HeldAnswer> => answer,
    emitStateChange: (): void => undefined, saveTransfer: async (t: FileTransfer): Promise<void> => { saved.push(t); },
    now: (): number => NOW,
  };
  return { deps, state, saved };
}

describe('the check', () => {
  it('applies and saves what changed, and only for this account', async () => {
    const other: FileTransfer = transfer('other', { sender_cid: '99' });
    const { deps, state, saved } = sync({ kind: 'held', held: NOTHING }, [transfer('s', {}), other]);
    await checkHeldTransfers(deps);
    expect(state.getTransfer('s')?.state).toBe('error');
    expect(saved.map((t: FileTransfer) => t.id)).toEqual(['s']);
    expect(state.getTransfer('other')?.state, 'another account\'s transfer was judged by this one\'s agent').toBe('transferring');
  });

  it('changes nothing when the agent could not be asked', async () => {
    const { deps, state, saved } = sync({ kind: 'failed', message: 'no session' }, [transfer('s', {})]);
    await checkHeldTransfers(deps);
    expect(state.getTransfer('s')?.state).toBe('transferring');
    expect(saved).toEqual([]);
  });
});
