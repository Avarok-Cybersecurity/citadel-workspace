/**
 * The server's answer to one group request, matched by the request id the caller minted and sent
 * with it: arm this BEFORE the request goes out. The caller reports a refusal itself, so the
 * shared failure toast (group-failure-toasts.ts) leaves this one alone.
 */
import { eventEmitter } from '@/lib/event-emitter';

/** Answers awaited here, and so reported by whoever is waiting. */
const awaited: Set<string> = new Set<string>();

export function reportedByItsCaller(requestId: string | undefined): boolean {
  return requestId !== undefined && awaited.has(requestId);
}

export interface GroupAnswerWait<T> {
  /** Settles with the answer's payload; rejects on a refusal or after `timeoutMs`. */
  readonly answered: Promise<T>;
  /** The request never went out: stop waiting. */
  readonly stop: () => void;
}

export function awaitGroupAnswer<T extends { requestId: string }>(event: 'group:respond-succeeded' | 'group:peer-list-received', requestId: string, timeoutMs: number): GroupAnswerWait<T> {
  awaited.add(requestId);
  let finish: (settle: () => void) => void = (): void => undefined;
  const answered: Promise<T> = new Promise<T>((resolve, reject) => {
    const offSuccess: () => void = eventEmitter.on<T>(event, (payload: T): void => {
      if (payload.requestId === requestId) finish(() => resolve(payload));
    });
    const offFailed: () => void = eventEmitter.on<{ requestId?: string; message: string }>('group:failed', (payload): void => {
      if (payload.requestId === requestId) finish(() => reject(new Error(payload.message)));
    });
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => finish(() => reject(new Error('No answer arrived.'))), timeoutMs);
    let done: boolean = false;
    finish = (settle: () => void): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      offSuccess();
      offFailed();
      // After this event's other listeners (the failure toast) have asked reportedByItsCaller.
      queueMicrotask((): void => { awaited.delete(requestId); });
      settle();
    };
  });
  answered.catch((): void => undefined);
  return { answered, stop: (): void => finish((): void => undefined) };
}
