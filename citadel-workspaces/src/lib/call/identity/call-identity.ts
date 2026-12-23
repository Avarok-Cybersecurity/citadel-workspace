/**
 * What this tab's call is attached to, and every time something arrived that was not for it.
 *
 * A call crosses a tab, a window's connection to an agent, a media session in that agent and a
 * connection to the peer, and each of those has a twin somewhere: another tab of the account,
 * another window on the session, an earlier session, the connection a re-dial replaced. This is
 * the one place the tab records which of each is ITS call's, so that everything else can ask
 * "is this mine?" instead of taking whatever arrives (docs/plans/connection-identity.md).
 *
 * One per tab, since a tab carries one call at a time. It holds no socket and imports nothing
 * that does.
 */

/** Why something was not acted on. Counted, and shown in the call diagnostics. */
export type NotForThisCall =
  | 'wrong_recipient'
  | 'unknown_call'
  | 'not_a_participant'
  | 'second_answer'
  | 'foreign_open'
  | 'relay_refused'
  | 'owned_by_another_window'
  | 'binding_mismatch'
  | 'binding_unresolved';

/** What the agent says a media session is attached to (`MediaSessionOpened.binding`). */
export interface SessionBinding {
  /** The connection to the peer, as both ends name it; null from a peer or agent that names none. */
  peerConnection: string | null;
  /** Orders this agent's sessions with the peer. */
  generation: bigint;
}

export type AnswerStanding = 'first' | 'same' | 'another';

/** How the two ends' names for the connection have compared, per peer (binding-agreement.ts). */
export interface AgreementStanding {
  inARow: number;
  reopens: number;
  unresolved: boolean;
}

/** How many of this tab's own open requests are remembered: far more than are ever in the air. */
const OWN_OPENS_KEPT: number = 64;

export class CallIdentity {
  private readonly counts: Map<NotForThisCall, number> = new Map<NotForThisCall, number>();
  private readonly ownOpens: Set<string> = new Set<string>();
  private readonly bindings: Map<bigint, SessionBinding> = new Map<bigint, SessionBinding>();
  private readonly answers: Map<string, string> = new Map<string, string>();
  readonly agreements: Map<bigint, AgreementStanding> = new Map<bigint, AgreementStanding>();
  /** Peers whose media session another window of this session holds (held-elsewhere.ts). */
  private readonly elsewhere: Set<bigint> = new Set<bigint>();
  /** The window named by the caller as the one that answered, per call. */
  private readonly confirmed: Set<string> = new Set<string>();

  /** `window` names this tab's call runtime to peers: random, and nothing else. */
  constructor(readonly window: string) {}

  count(reason: NotForThisCall): void {
    this.counts.set(reason, (this.counts.get(reason) ?? 0) + 1);
  }

  counted(reason: NotForThisCall): number {
    return this.counts.get(reason) ?? 0;
  }

  snapshot(): ReadonlyMap<NotForThisCall, number> {
    return new Map(this.counts);
  }

  /** This tab is about to send a MediaOpen with this request id. */
  issued(requestId: string): void {
    this.ownOpens.add(requestId);
    if (this.ownOpens.size <= OWN_OPENS_KEPT) return;
    const oldest: string | undefined = this.ownOpens.values().next().value;
    if (oldest !== undefined) this.ownOpens.delete(oldest);
  }

  /** Whether an answer names a MediaOpen this tab sent. */
  isOwnOpen(requestId: unknown): boolean {
    return typeof requestId === 'string' && this.ownOpens.has(requestId);
  }

  bound(peer: bigint, binding: SessionBinding | null): void {
    if (binding === null) this.bindings.delete(peer);
    else this.bindings.set(peer, binding);
  }

  bindingFor(peer: bigint): SessionBinding | null {
    return this.bindings.get(peer) ?? null;
  }

  /** The agent refused this tab's open with `peer`: another window holds that session. Or no longer. */
  heldElsewhere(peer: bigint, held: boolean): void {
    if (held) this.elsewhere.add(peer);
    else this.elsewhere.delete(peer);
  }

  peersHeldElsewhere(): bigint[] {
    return [...this.elsewhere];
  }

  /**
   * The caller's record of which window of `peer`'s account answered `callId`. The first to
   * answer is the call's; a later answer from another window is not.
   */
  answered(callId: string, peer: bigint, window: string): AnswerStanding {
    const key: string = `${callId}:${peer}`;
    const first: string | undefined = this.answers.get(key);
    if (first === undefined) {
      this.answers.set(key, window);
      return 'first';
    }
    return first === window ? 'same' : 'another';
  }

  answeredBy(callId: string, peer: bigint): string | null {
    return this.answers.get(`${callId}:${peer}`) ?? null;
  }

  /** The caller named this window as the one that answered `callId`. */
  confirmedHere(callId: string): void {
    this.confirmed.add(callId);
  }

  isConfirmedHere(callId: string): boolean {
    return this.confirmed.has(callId);
  }

  /** A call ended: what it was attached to goes. The counts stay: they are the tab's, shown in
   *  the diagnostics of whichever call is looked at next. */
  callEnded(): void {
    this.bindings.clear();
    this.elsewhere.clear();
    this.agreements.clear();
    this.answers.clear();
    this.confirmed.clear();
  }
}

export const callIdentity: CallIdentity = new CallIdentity(crypto.randomUUID());

/** A `MediaSessionOpened.binding` (or `MediaSessionClosed.binding`), checked: it comes off a socket. */
export function readBinding(value: unknown): SessionBinding | null {
  if (typeof value !== 'object' || value === null) return null;
  const v: Record<string, unknown> = value as Record<string, unknown>;
  const connection: unknown = v.peer_connection;
  const generation: unknown = v.generation;
  if (connection !== null && connection !== undefined && typeof connection !== 'string') return null;
  const ordered: bigint | null =
    typeof generation === 'bigint' ? generation
    : typeof generation === 'number' && Number.isSafeInteger(generation) && generation >= 0 ? BigInt(generation)
    : null;
  if (ordered === null) return null;
  return { peerConnection: connection ?? null, generation: ordered };
}
