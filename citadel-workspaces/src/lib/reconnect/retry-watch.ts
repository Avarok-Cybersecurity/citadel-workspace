/**
 * Feeds this tab's retry strip (retry-progress.ts) from the wire: only this tab's own session
 * counts, as with the server-link notifications (server-reconnect.ts). A socket that died can
 * no longer say how the attempts ended, so its loss clears them.
 */
import { applyRetryNotice, NO_RETRIES, readRetryNotice, retryProgress, type RetryNotice } from './retry-progress';

export interface RetryWatchIO {
  on: (event: string, handler: (payload: unknown) => void) => void;
  off: (event: string, handler: (payload: unknown) => void) => void;
  /** This tab's session, or null when it has none. */
  ownCid: () => Promise<bigint | null>;
  now: () => number;
  /** Where a failure to read the tab's session is recorded. */
  failed: (error: unknown) => void;
}

/** Starts listening; the returned function stops and clears what was shown. */
export function watchRetries(io: RetryWatchIO): () => void {
  // In arrival order: each awaits the tab's session, and an ending must not overtake its attempt.
  let queue: Promise<void> = Promise.resolve();
  const onMessage = (message: unknown): void => {
    const notice: RetryNotice | null = readRetryNotice(message);
    if (notice === null) return;
    queue = queue
      .then(async (): Promise<void> => {
        if ((await io.ownCid()) !== notice.cid) return;
        retryProgress.set(applyRetryNotice(retryProgress.get(), notice, io.now()));
      })
      .catch(io.failed);
  };
  const clear = (): void => retryProgress.set(NO_RETRIES);
  io.on('websocket-message', onMessage);
  io.on('websocket-disconnected', clear);
  return (): void => {
    io.off('websocket-message', onMessage);
    io.off('websocket-disconnected', clear);
    clear();
  };
}
