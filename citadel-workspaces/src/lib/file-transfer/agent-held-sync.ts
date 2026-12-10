/**
 * Bringing the page's transfer records in line with what the agent holds.
 *
 * Asked once this tab's session is up (`session:startup-complete`, which follows
 * a reload's claim and a sign-in after the agent came back) and once the
 * account's history has loaded. A failed question is not an answer: nothing
 * changes. Decisions are agent-held.ts's.
 */
import { eventEmitter } from '../event-emitter';
import { debugLog } from '@/lib/debug-config';
import { reconciledTransfers, type HeldAnswer } from './agent-held';
import { askHeldTransfers, type AskHeldTransfers } from './agent-held-io';
import type { FileTransfer } from './types';

export interface HeldSyncDeps {
  state: { getAllTransfers(): FileTransfer[]; setTransfer(transfer: FileTransfer): void };
  currentCid: () => Promise<bigint | null>;
  ask: AskHeldTransfers;
  emitStateChange: (transfer: FileTransfer) => void;
  saveTransfer: (transfer: FileTransfer) => Promise<void>;
  now: () => number;
}

export async function checkHeldTransfers(deps: HeldSyncDeps): Promise<void> {
  const cid: bigint | null = await deps.currentCid();
  if (cid === null) return;
  const askedAt: number = deps.now();
  const answer: HeldAnswer = await deps.ask(cid);
  if (answer.kind === 'failed') {
    debugLog('FileTransferService', 'could not learn which transfers the agent holds; nothing changed', answer.message);
    return;
  }
  for (const next of reconciledTransfers(deps.state.getAllTransfers(), cid, answer.held, askedAt, deps.now())) {
    deps.state.setTransfer(next);
    deps.emitStateChange(next);
    await deps.saveTransfer(next);
  }
}

/** Checks on every session start, asking the agent over the socket; returns the check, for the history load to run too. */
export function bindHeldTransferChecks(base: Omit<HeldSyncDeps, 'ask' | 'now'>): () => void {
  const deps: HeldSyncDeps = { ...base, ask: askHeldTransfers, now: (): number => Date.now() };
  const check = (): void => {
    checkHeldTransfers(deps).catch((error: unknown): void => debugLog('FileTransferService', 'held-transfer check failed', error));
  };
  eventEmitter.on('session:startup-complete', check);
  return check;
}
