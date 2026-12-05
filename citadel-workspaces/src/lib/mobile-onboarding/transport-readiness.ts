/**
 * Whether this tab can reach an agent yet: the one place that says so.
 *
 * The page renders before the transport is chosen (the loopback probe and the in-page agent's
 * start run behind it), so a press can arrive while the choice is still being made. Everything
 * that needs an agent answer waits here rather than holding the screen: `whenReady` is the
 * awaitable, `get`/`subscribe` the state a control shows.
 *
 * `selecting` again during a handover or after the socket is lost: a request made then waits for
 * the next transport instead of going to the one being left. `failed` carries a typed reason and
 * rejects every waiter with it, so no control can wait for ever on a choice that will not come.
 */
import { notifyEach } from '@/lib/notify-listeners';

export type ReadyTransport = 'loopback' | 'worker';

export type TransportFailureReason =
  /** This device cannot run the agent in the page and has none installed. */
  | 'unavailable'
  /** The chosen transport did not open. */
  | 'did-not-open';

export class AgentTransportFailedError extends Error {
  constructor(readonly reason: TransportFailureReason, readonly why: string) {
    super(why);
    this.name = 'AgentTransportFailedError';
  }
}

export type TransportReadiness =
  | { readonly kind: 'selecting' }
  | { readonly kind: 'ready'; readonly mode: ReadyTransport }
  | { readonly kind: 'failed'; readonly error: AgentTransportFailedError };

export interface TransportReadinessSource {
  get(): TransportReadiness;
  subscribe(listener: () => void): () => void;
  /** Resolves with the transport once one is ready; rejects with the typed failure. */
  whenReady(): Promise<ReadyTransport>;
  selecting(): void;
  ready(mode: ReadyTransport): void;
  failed(error: AgentTransportFailedError): void;
  /**
   * Keeps this tab `selecting` across a handover, whose steps open and close transports: what
   * they report is kept, and the returned release enters the last of it. Requests made meanwhile
   * wait for the transport the handover ends on, not the one it passes through.
   */
  hold(): () => void;
}

interface Waiter {
  resolve(mode: ReadyTransport): void;
  reject(error: AgentTransportFailedError): void;
}

const SELECTING: TransportReadiness = { kind: 'selecting' };

export function createTransportReadiness(): TransportReadinessSource {
  let state: TransportReadiness = SELECTING;
  const listeners: Set<() => void> = new Set<() => void>();
  let waiters: Waiter[] = [];
  let held: { last: TransportReadiness | null } | null = null;

  const enter = (next: TransportReadiness): void => {
    state = next;
    if (next.kind !== 'selecting') {
      const settled: Waiter[] = waiters;
      waiters = [];
      for (const w of settled) {
        if (next.kind === 'ready') w.resolve(next.mode);
        else w.reject(next.error);
      }
    }
    notifyEach(listeners, 'transport-readiness');
  };

  return {
    get: (): TransportReadiness => state,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    whenReady: (): Promise<ReadyTransport> => {
      if (state.kind === 'ready') return Promise.resolve(state.mode);
      if (state.kind === 'failed') return Promise.reject(state.error);
      return new Promise<ReadyTransport>((resolve: (m: ReadyTransport) => void, reject: (e: AgentTransportFailedError) => void): void => {
        waiters.push({ resolve, reject });
      });
    },
    selecting: (): void => {
      if (held !== null) held.last = null;
      if (state.kind !== 'selecting') enter(SELECTING);
    },
    ready: (mode: ReadyTransport): void => {
      if (held !== null) held.last = { kind: 'ready', mode };
      else enter({ kind: 'ready', mode });
    },
    failed: (error: AgentTransportFailedError): void => {
      if (held !== null) held.last = { kind: 'failed', error };
      else enter({ kind: 'failed', error });
    },
    hold: (): (() => void) => {
      if (held !== null) throw new Error('transport readiness is already held by a handover');
      const mine: { last: TransportReadiness | null } = { last: null };
      held = mine;
      if (state.kind !== 'selecting') enter(SELECTING);
      return (): void => {
        if (held !== mine) return;
        held = null;
        if (mine.last !== null) enter(mine.last);
      };
    },
  };
}

/** This tab's: written by the leader's socket set-up (websocket/initialization.ts). */
export const transportReadiness: TransportReadinessSource = createTransportReadiness();
