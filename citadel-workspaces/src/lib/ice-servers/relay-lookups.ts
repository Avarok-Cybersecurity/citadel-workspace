/**
 * The last answer of each session's relay lookup, so the Network path dialog can say why a session
 * has no relays instead of drawing nothing. Found live: a call listed only its direct path, and
 * nothing said whether relays were never given, refused, or could not be fetched.
 *
 * Holds what was answered and when, never a credential. Pure state plus listeners: the lookup
 * (cache.ts, lazy-turn-source.ts) records into it, the dialog reads it.
 */

/** Why a lookup broke, as opposed to the workspace saying no. */
export type RelayLookupCause = 'timed_out' | 'connection_lost' | 'error';

export type RelayLookup =
  | { kind: 'given'; count: number; atMs: number }
  /** The workspace has no relay for this session (`IceServersUnavailable`). */
  | { kind: 'not_configured'; reason: string; atMs: number }
  /** The workspace refused the request (`Error`, e.g. not a member). */
  | { kind: 'refused'; reason: string; atMs: number }
  /** No answer could be had: the lookup itself broke. */
  | { kind: 'unreachable'; cause: RelayLookupCause; reason: string; atMs: number };

export type RelayLookupRecorder = (cid: bigint, lookup: RelayLookup) => void;

/** The lookup timed out waiting for the workspace's answer. */
export class RelayLookupTimeout extends Error {}
/** The connection to the agent closed before an answer came. */
export class RelayLookupLost extends Error {}

/** How a thrown lookup error reads as a cause. */
export function causeOf(error: unknown): RelayLookupCause {
  if (error instanceof RelayLookupTimeout) return 'timed_out';
  if (error instanceof RelayLookupLost) return 'connection_lost';
  return 'error';
}

export class RelayLookupLog {
  private readonly last: Map<bigint, RelayLookup> = new Map();
  private readonly listeners: Set<() => void> = new Set();

  record(cid: bigint, lookup: RelayLookup): void {
    this.last.set(cid, lookup);
    for (const listener of [...this.listeners]) listener();
  }

  get(cid: bigint | null): RelayLookup | null {
    return cid === null ? null : this.last.get(cid) ?? null;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return (): void => { this.listeners.delete(listener); };
  }
}

/** The app's one log; the lookup records into it, the Network path dialog reads it. */
export const relayLookups: RelayLookupLog = new RelayLookupLog();
