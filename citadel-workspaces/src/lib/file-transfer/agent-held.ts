/**
 * What the agent holds, and what a transfer becomes when it is not held. Pure.
 *
 * The agent owns a transfer; this page keeps only its record. After a reload the
 * page reattached to a moving transfer by the request id its ticks carry and showed
 * "Resuming…" until they came (reload-recovery.ts). After an agent restart they
 * never come: the bubble stayed on "transferring…" for good. So the page asks the
 * agent which transfers it holds (InternalServiceRequest::HeldFileTransfers) and
 * believes the answer:
 *   - a stream still moving, or an offer still waiting, is left as it is;
 *   - a stream that finished while no page listened takes its ending;
 *   - one the agent does not hold stopped: a send whose bytes this browser kept
 *     goes again by itself (send-queue-hold.ts); one without them fails with
 *     "Send again"; a download fails and says it stopped; an offer can no longer
 *     be answered.
 * A transfer that changed after the question was asked is left alone: it may have
 * started since, and the answer cannot speak for it.
 */
import type { HeldFileTransfersSuccess, InternalServiceRequest } from 'citadel-internal-service-wasm-client';
import type { FileTransfer } from './types';

type HeldLists = Pick<HeldFileTransfersSuccess, 'moving' | 'finished' | 'offers'>;

/** The agent's lists as lookups: ids as strings, and `finished` as request id to whether it completed. */
export type HeldTransfers = {
  readonly [K in keyof HeldLists]: K extends 'finished' ? ReadonlyMap<string, boolean> : ReadonlySet<string>;
};

export type HeldAnswer = { kind: 'held'; held: HeldTransfers } | { kind: 'failed'; message: string };

export const STOPPED_SEND_REASON: string = 'This file stopped sending because your app restarted. Send it again to finish.';
export const ENDED_SEND_REASON: string = 'This file stopped sending before it finished. Send it again to finish.';
export const STOPPED_RECEPTION_REASON: string = 'This download stopped because your app restarted before it finished.';
export const ENDED_RECEPTION_REASON: string = 'This download stopped before it finished.';
export const STOPPED_OFFER_REASON: string = 'This offer can no longer be answered: your app restarted after it arrived.';

export function heldTransfersRequest(requestId: string, cid: bigint): InternalServiceRequest {
  return { HeldFileTransfers: { request_id: requestId, cid } };
}

const isRecord: (value: unknown) => value is Record<string, unknown> = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

function idList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const ids: string[] = [];
  for (const id of value) {
    if (typeof id !== 'string' && typeof id !== 'bigint' && typeof id !== 'number') return null;
    ids.push(id.toString());
  }
  return ids;
}

function finishedMap(value: unknown): Map<string, boolean> | null {
  if (!Array.isArray(value)) return null;
  const finished: Map<string, boolean> = new Map<string, boolean>();
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.request_id !== 'string' || typeof entry.complete !== 'boolean') return null;
    finished.set(entry.request_id, entry.complete);
  }
  return finished;
}

/** This request's answer in an agent message, or null when the message is not one. */
export function heldTransfersAnswer(message: unknown, requestId: string): HeldAnswer | null {
  if (!isRecord(message)) return null;
  const success: unknown = message.HeldFileTransfersSuccess;
  if (isRecord(success) && success.request_id === requestId) {
    const answer: Partial<HeldFileTransfersSuccess> = success;
    const moving: string[] | null = idList(answer.moving);
    const offers: string[] | null = idList(answer.offers);
    const finished: Map<string, boolean> | null = finishedMap(answer.finished);
    if (moving === null || offers === null || finished === null) {
      return { kind: 'failed', message: 'the agent answered with a malformed list of transfers' };
    }
    return { kind: 'held', held: { moving: new Set<string>(moving), finished, offers: new Set<string>(offers) } };
  }
  const failure: unknown = message.HeldFileTransfersFailure;
  if (isRecord(failure) && failure.request_id === requestId) {
    return { kind: 'failed', message: typeof failure.message === 'string' ? failure.message : 'the agent refused' };
  }
  return null;
}

function ownCid(t: FileTransfer): string {
  return t.isIncoming ? t.recipient_cid : t.sender_cid;
}

function stopped(t: FileTransfer, now: number, reason: { send: string; reception: string }): FileTransfer {
  if (!t.isIncoming && t.bytesKept === true) {
    const { tickRequestId: _gone, ...rest } = t;
    return { ...rest, state: 'queued', progress: 0, resuming: true, updatedAt: now };
  }
  if (!t.isIncoming) {
    return { ...t, state: 'error', progress: 0, resuming: false, errorMessage: reason.send, resendable: true, updatedAt: now };
  }
  // A path for a file that never finished is not one to offer to open.
  const { downloadPath: _unfinished, ...rest } = t;
  return { ...rest, state: 'error', progress: 0, resuming: false, errorMessage: reason.reception, updatedAt: now };
}

/** What `t` becomes in the light of `held`, or null to leave it as it is. */
export function reconcileWithAgent(t: FileTransfer, held: HeldTransfers, askedAt: number, now: number): FileTransfer | null {
  if (t.updatedAt > askedAt) return null;
  if (t.isIncoming && t.state === 'pending' && t.objectId !== undefined) {
    if (held.offers.has(t.objectId)) return null;
    return { ...t, state: 'expired', progress: 0, resuming: false, errorMessage: STOPPED_OFFER_REASON, updatedAt: now };
  }
  if (t.state !== 'transferring' || t.tickRequestId === undefined) return null;
  if (held.moving.has(t.tickRequestId)) return null;
  const completed: boolean | undefined = held.finished.get(t.tickRequestId);
  if (completed === true) return { ...t, state: 'complete', progress: 100, resuming: false, updatedAt: now };
  if (completed === false) return stopped(t, now, { send: ENDED_SEND_REASON, reception: ENDED_RECEPTION_REASON });
  return stopped(t, now, { send: STOPPED_SEND_REASON, reception: STOPPED_RECEPTION_REASON });
}

/** The transfers of `cid` that change, each as it becomes. */
export function reconciledTransfers(transfers: readonly FileTransfer[], cid: bigint, held: HeldTransfers, askedAt: number, now: number): FileTransfer[] {
  const own: string = cid.toString();
  return transfers
    .filter((t: FileTransfer): boolean => ownCid(t) === own)
    .map((t: FileTransfer): FileTransfer | null => reconcileWithAgent(t, held, askedAt, now))
    .filter((t: FileTransfer | null): t is FileTransfer => t !== null);
}
