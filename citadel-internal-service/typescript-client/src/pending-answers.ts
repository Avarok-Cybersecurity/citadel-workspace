/**
 * Requests waiting for their answer, keyed by request id.
 *
 * The agent echoes the request id on every answer to Connect and Register, including the
 * ConnectSuccess a `connect_after_register` sends. Matching on that id, not on the answer's
 * kind, keeps an unrelated or stale answer (another window's sign-in, an earlier attempt's late
 * reply) from settling a request it does not answer, and lets two requests wait at once.
 */
import type { InternalServiceResponse } from './types/InternalServiceResponse';

type Variant = string;
type AnswerPayload = { request_id?: string | null; message?: string };

interface Waiter {
    readonly succeeds: readonly Variant[];
    readonly fails: readonly Variant[];
    readonly resolve: (payload: unknown) => void;
    readonly reject: (error: Error) => void;
    readonly timer: ReturnType<typeof setTimeout>;
}

export class PendingAnswers {
    private readonly waiting = new Map<string, Waiter>();

    /**
     * Resolves with the payload of the first answer to `requestId` whose kind is in `succeeds`;
     * rejects on one in `fails`, with that answer's message, or after `timeoutMs`.
     */
    wait<T>(requestId: string, succeeds: readonly Variant[], fails: readonly Variant[], timeoutMs: number): Promise<T> {
        if (this.waiting.has(requestId)) {
            return Promise.reject(new Error(`Request ${requestId} is already waiting for its answer`));
        }
        return new Promise<T>((resolve, reject) => {
            const timer = setTimeout(() => {
                this.waiting.delete(requestId);
                reject(new Error(`Timeout waiting for ${succeeds.join(' or ')} after ${timeoutMs}ms`));
            }, timeoutMs);
            this.waiting.set(requestId, { succeeds, fails, resolve: resolve as (payload: unknown) => void, reject, timer });
        });
    }

    /** Settles the request `message` answers, if one is waiting and the answer is one it expects. */
    settle(message: InternalServiceResponse): void {
        const [variant, payload] = Object.entries(message)[0] as [Variant, AnswerPayload | null];
        const id = payload?.request_id;
        if (typeof id !== 'string') return;
        const waiter = this.waiting.get(id);
        if (!waiter) return;
        if (waiter.succeeds.includes(variant)) {
            this.finish(id, waiter);
            waiter.resolve(payload);
        } else if (waiter.fails.includes(variant)) {
            this.finish(id, waiter);
            waiter.reject(new Error(payload?.message || `${variant} for request ${id}`));
        }
    }

    /** Rejects `requestId`'s wait with `error`, if it is waiting. */
    cancel(requestId: string, error: Error): void {
        const waiter = this.waiting.get(requestId);
        if (!waiter) return;
        this.finish(requestId, waiter);
        waiter.reject(error);
    }

    /** Rejects every wait with `error`: the connection they were answered on is gone. */
    cancelAll(error: Error): void {
        for (const id of [...this.waiting.keys()]) this.cancel(id, error);
    }

    private finish(id: string, waiter: Waiter): void {
        clearTimeout(waiter.timer);
        this.waiting.delete(id);
    }
}
