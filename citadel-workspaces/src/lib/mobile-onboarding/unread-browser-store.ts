/**
 * The page opened on the installed agent, and what the browser's own agent did last cannot be read
 * (return-to-installed-agent.ts). Nothing is sent meanwhile and the page tries again; where that
 * keeps failing, the person may choose to go on without it (agent-setup/UnreadBrowserStoreNotice.tsx).
 *
 * It fails only after the installed agent answered, so a choice offered here is one it can carry
 * out; an attempt that ends in any other way, as where that agent is gone, takes the offer back.
 */
import { notifyEach } from '@/lib/notify-listeners';
import { debugLog } from '@/lib/debug-config';
import { sessionGet, sessionRemove, sessionSet } from '@/lib/safe-session-storage';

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
  /** The person chose to go on without it, until it opens. */
  goOnWithoutIt(): void;
  goesOnWithoutIt(): boolean;
  /** It opened: what the browser's agent does from here on is not what was given up. */
  storeOpened(): void;
}

/** Where the choice is kept. Signing in again loads the page anew, so it outlives the page. */
export interface ChoiceMemory {
  read(): boolean;
  write(chosen: boolean): void;
}

export function createUnreadBrowserStore(choice: ChoiceMemory): UnreadBrowserStore {
  let failures: number = 0;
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
    goOnWithoutIt: (): void => choice.write(true),
    goesOnWithoutIt: (): boolean => choice.read(),
    storeOpened: (): void => choice.write(false),
  };
}

const CHOICE_KEY: string = 'citadel:goes-on-without-the-browsers-agent';

/** The choice as this tab keeps it, also where session storage refuses: then for this page alone. */
function tabChoice(): ChoiceMemory {
  let chosen: boolean = sessionGet(CHOICE_KEY) !== null;
  return {
    read: (): boolean => chosen,
    write: (next: boolean): void => {
      chosen = next;
      if (!next) return sessionRemove(CHOICE_KEY);
      if (!sessionSet(CHOICE_KEY, '1')) debugLog('UnreadBrowserStore', 'Session storage refused the choice; it holds for this page alone.');
    },
  };
}

/** This page's: written as its client is opened (resolve-agent-transport.ts). */
export const unreadBrowserStore: UnreadBrowserStore = createUnreadBrowserStore(tabChoice());
