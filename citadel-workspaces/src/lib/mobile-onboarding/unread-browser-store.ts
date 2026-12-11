/**
 * The page opened on the installed agent, and what the browser's own agent did last cannot be read
 * (return-to-installed-agent.ts). Nothing is sent meanwhile and the page tries again; where that
 * keeps failing, the person may choose to go on without it (agent-setup/UnreadBrowserStoreNotice.tsx).
 *
 * It fails only after the installed agent answered, so a choice offered here is one it can carry
 * out; an attempt that ends in any other way, as where that agent is gone, takes the offer back.
 */
import { notifyEach } from '@/lib/notify-listeners';

/** Failures in a row before going on without it is offered: one may be a worker that was slow to start. */
export const OFFER_AFTER_FAILURES: number = 2;

/** Whether the browser has anything newer is unknown, so nothing may be sent. */
export class BrowserStoreUnreadError extends Error {
  constructor(readonly failure: unknown) {
    super(`This browser could not read what it last did with your account, so nothing is sent yet: ${failure instanceof Error ? failure.message : String(failure)}`);
    this.name = 'BrowserStoreUnreadError';
  }
}

export interface UnreadBrowserStore {
  /** Attempts in a row that ended in it. */
  failures(): number;
  subscribe(listener: () => void): () => void;
  /** How an attempt to open the page's client ended; `null` where it opened. */
  attemptEnded(error: unknown): void;
  /** The person chose to go on without it, for as long as this page lives. */
  goOnWithoutIt(): void;
  goesOnWithoutIt(): boolean;
}

export function createUnreadBrowserStore(): UnreadBrowserStore {
  let failures: number = 0;
  let goesOn: boolean = false;
  const listeners: Set<() => void> = new Set<() => void>();
  return {
    failures: (): number => failures,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    attemptEnded: (error: unknown): void => {
      const next: number = error instanceof BrowserStoreUnreadError ? failures + 1 : 0;
      if (next === failures) return;
      failures = next;
      notifyEach(listeners, 'unread-browser-store');
    },
    goOnWithoutIt: (): void => { goesOn = true; },
    goesOnWithoutIt: (): boolean => goesOn,
  };
}

/** This page's: written as its client is opened (resolve-agent-transport.ts). */
export const unreadBrowserStore: UnreadBrowserStore = createUnreadBrowserStore();
