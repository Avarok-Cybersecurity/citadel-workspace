/**
 * The one way out to the agent: every request this tab sends for itself or for a follower.
 *
 * A request made before the transport is chosen, or while a handover is choosing the next one,
 * is queued here and sent when transport-readiness says a transport is ready, in the order the
 * requests were made. Each is sent exactly once: the queue never resends, and an entry leaves
 * the queue before its send starts. None is dropped: a transport that fails rejects every queued
 * request with the typed failure, which the control that made it shows.
 *
 * `start` asks for the transport (the service's init, which also settles leader or follower); it
 * is idempotent and runs before each wait, so a request after a failure is a fresh attempt rather
 * than the old rejection replayed.
 */
import type { TransportReadinessSource } from './transport-readiness';

export interface AgentRequestQueueDeps {
  readonly readiness: TransportReadinessSource;
  readonly start: () => Promise<void>;
  /**
   * True in a follower tab once started: its requests go to the leader, whose own queue waits
   * on the leader's transport, so this tab's readiness (never decided here) does not hold them.
   */
  readonly followsLeader: () => boolean;
}

export interface AgentRequestQueue {
  /** Resolves when `send` has run on a ready transport; rejects with its error or the failure. */
  submit(send: () => Promise<void>): Promise<void>;
}

interface Entry {
  readonly send: () => Promise<void>;
  resolve(): void;
  reject(error: unknown): void;
}

export function createAgentRequestQueue(deps: AgentRequestQueueDeps): AgentRequestQueue {
  const queue: Entry[] = [];
  let draining: boolean = false;

  const awaitTransport = async (): Promise<void> => {
    // Checked again after each wake-up: ready can lapse (a handover begins) before this runs.
    for (;;) {
      await deps.start();
      if (deps.followsLeader() || deps.readiness.get().kind === 'ready') return;
      await deps.readiness.whenReady();
    }
  };

  const failEveryQueued = (error: unknown): void => {
    for (const entry of queue.splice(0)) entry.reject(error);
  };

  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      while (queue.length > 0) {
        try {
          await awaitTransport();
        } catch (error: unknown) {
          failEveryQueued(error);
          continue;
        }
        const head: Entry = queue.shift() as Entry;
        try {
          await head.send();
          head.resolve();
        } catch (error: unknown) {
          head.reject(error);
        }
      }
    } finally {
      draining = false;
    }
  };

  return {
    submit: (send: () => Promise<void>): Promise<void> => {
      const settled: Promise<void> = new Promise<void>((resolve: () => void, reject: (e: unknown) => void): void => {
        queue.push({ send, resolve, reject });
      });
      void drain();
      return settled;
    },
  };
}
