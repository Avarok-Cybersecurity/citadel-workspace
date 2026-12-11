/**
 * Waiting briefly for a just-promoted leader's socket to exist.
 *
 * A tab that has won leadership is active before its socket is created, and
 * failing a proxied request in that window loses a real user operation to a
 * race they cannot see. It matters most in exactly the case that produces it: a
 * backgrounded leader has its heartbeat timer throttled by the browser to
 * roughly once a minute against a five second dead-leader timeout, so a
 * foreground follower challenges, briefly activates, and is demoted again by
 * the real leader's next event-driven reply — which is not throttled.
 *
 * Bounded, because holding indefinitely is the opposite mistake. With no socket
 * coming at all, an unbounded hold leaves the follower waiting out the queue's
 * retries rather than being told quickly that nobody is listening. The window
 * sits well under that retry deadline, so a flap resolves inside it and a
 * genuine absence still fails at about the time it always did.
 *
 * Announced, not polled. This was a 50 ms poll because the send function was
 * registered by plain assignment, and a separate event would have been a second
 * thing to keep in step with it. Here the slot IS the registration: setting it
 * is what releases the waiters, so there is nothing else to keep in step.
 */

import type { WindowTimer } from '@/lib/page-timer';

export const SOCKET_READY_WINDOW_MS: number = 1500;

export class AwaitedSlot<T> {
  private value: T | null = null;
  private readonly waiters: Set<(value: T) => void> = new Set<(value: T) => void>();

  constructor(private readonly windowMs: number, private readonly timer: WindowTimer) {}

  get(): T | null {
    return this.value;
  }

  set(value: T | null): void {
    this.value = value;
    if (value === null) return;
    const released: Array<(value: T) => void> = [...this.waiters];
    this.waiters.clear();
    for (const release of released) release(value);
  }

  /** The value as soon as it is set, or null when the window passes first. */
  whenSet(): Promise<T | null> {
    if (this.value !== null) return Promise.resolve(this.value);
    return new Promise<T | null>((resolve: (value: T | null) => void): void => {
      const release = (value: T): void => { cancel(); resolve(value); };
      const cancel: () => void = this.timer((): void => {
        this.waiters.delete(release);
        resolve(null);
      }, this.windowMs);
      this.waiters.add(release);
    });
  }
}
