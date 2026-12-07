/**
 * Signing in on a new device with another one: make an offer, leave it in the drop box, show
 * its code, wait for the other device's hello, show the six digits, and, only once the person
 * says they match, wait for the sealed grant and hand it to the agent, which signs in with it.
 *
 * `joinStep` is the whole of what may happen next, as a pure function; `JoinFlow` runs it
 * against the agent, the drop box and the clock it is given.
 */
import type { DropBox } from './drop-box';
import type { Enrolled, JoinOffer, Joined, JoiningAgent } from './pairing-agent';
import { awaitSlot, leaveInSlot, PairingCancelled, stopOf, type PairingStop, type PairingTiming } from './flow-common';

/**
 * A handover's proof, on its way to the old primary: `none` when this device was not made the
 * primary. `undelivered` leaves the root on the old primary too, which tells its person so.
 */
export type ProofDelivery = 'none' | 'delivered' | { undelivered: string };

export type JoinState =
  | { step: 'starting' }
  | { step: 'showing'; qrText: string }
  | { step: 'comparing'; shortCode: string }
  | { step: 'waiting'; shortCode: string }
  | { step: 'signing-in' }
  | { step: 'joined'; joined: Joined; proof: ProofDelivery }
  | { step: 'stopped'; stop: PairingStop; detail: string };

export type JoinEvent =
  | { kind: 'offered'; qrText: string }
  | { kind: 'hello'; shortCode: string }
  | { kind: 'codes-match' }
  | { kind: 'codes-differ' }
  | { kind: 'granted' }
  | { kind: 'joined'; joined: Joined; proof: ProofDelivery }
  | { kind: 'failed'; stop: PairingStop; detail: string };

/** The state after `event`, or null when `event` cannot happen in `state`. */
export function joinStep(state: JoinState, event: JoinEvent): JoinState | null {
  if (event.kind === 'failed') {
    return state.step === 'stopped' || state.step === 'joined' ? null : { step: 'stopped', stop: event.stop, detail: event.detail };
  }
  switch (state.step) {
    case 'starting': return event.kind === 'offered' ? { step: 'showing', qrText: event.qrText } : null;
    case 'showing': return event.kind === 'hello' ? { step: 'comparing', shortCode: event.shortCode } : null;
    case 'comparing':
      if (event.kind === 'codes-match') return { step: 'waiting', shortCode: state.shortCode };
      if (event.kind === 'codes-differ') return { step: 'stopped', stop: 'codes-differ', detail: 'the codes differ' };
      return null;
    case 'waiting': return event.kind === 'granted' ? { step: 'signing-in' } : null;
    case 'signing-in': return event.kind === 'joined' ? { step: 'joined', joined: event.joined, proof: event.proof } : null;
    default: return null;
  }
}

export interface JoinDeps {
  agent: JoiningAgent;
  dropBox: DropBox;
  timing: PairingTiming;
}

export class JoinFlow {
  private current: JoinState = { step: 'starting' };
  private pairing: { pairingId: string; digestHex: string; startedAt: number } | null = null;

  constructor(private readonly deps: JoinDeps, private readonly onChange: (state: JoinState) => void) {}

  get state(): JoinState { return this.current; }

  /**
   * `event`, when it fits the state. One that does not fit arrived after the flow stopped or moved
   * on: the state as it stands is the answer, and a caller that must know asks `moved`.
   */
  private apply(event: JoinEvent): void {
    const next: JoinState | null = joinStep(this.current, event);
    if (next === null) return;
    this.current = next;
    this.onChange(next);
  }

  /** Applies `event` and answers whether it moved the flow. */
  private moved(event: JoinEvent): boolean {
    const before: JoinState = this.current;
    this.apply(event);
    return this.current !== before;
  }

  private readonly stopped = (): boolean => this.current.step === 'stopped';

  private fail(error: unknown): void {
    const { stop, detail } = stopOf(error);
    this.apply({ kind: 'failed', stop, detail });
  }

  /** Makes the offer, leaves it in the drop box, and waits for the other device's hello. */
  async start(label: string, tenantOrigin: string): Promise<void> {
    if (this.current.step !== 'starting' || this.pairing !== null) return;
    try {
      const offer: JoinOffer = await this.deps.agent.begin(label, tenantOrigin);
      this.pairing = { pairingId: offer.pairingId, digestHex: offer.digestHex, startedAt: this.deps.timing.now() };
      await this.deps.dropBox.put(offer.digestHex, 'offer', offer.offer);
      if (!this.moved({ kind: 'offered', qrText: offer.qrText })) return;
      const hello: Uint8Array = await awaitSlot(this.deps.dropBox, offer.digestHex, 'hello', this.deps.timing, this.pairing.startedAt, this.stopped);
      const shortCode: string = await this.deps.agent.hello(offer.pairingId, hello);
      this.apply({ kind: 'hello', shortCode });
    } catch (error) {
      if (!(error instanceof PairingCancelled)) this.fail(error);
    }
  }

  /** The person's answer to "do these six digits match?". Only a yes waits for a grant. */
  async answer(codesMatch: boolean): Promise<void> {
    if (this.current.step !== 'comparing' || this.pairing === null) return;
    const { pairingId, digestHex, startedAt } = this.pairing;
    if (!codesMatch) {
      this.apply({ kind: 'codes-differ' });
      try { await this.deps.agent.decline(pairingId); } catch { /* the pairing is over either way */ }
      return;
    }
    try {
      await this.deps.agent.confirm(pairingId);
      if (!this.moved({ kind: 'codes-match' })) return;
      const grant: Uint8Array = await awaitSlot(this.deps.dropBox, digestHex, 'grant', this.deps.timing, startedAt, this.stopped);
      if (!this.moved({ kind: 'granted' })) return;
      const enrolled: Enrolled = await this.deps.agent.grant(pairingId, grant);
      const signedIn: Promise<void | Error> = enrolled.signedIn.catch((e: unknown): Error => (e instanceof Error ? e : new Error(String(e))));
      const proof: ProofDelivery = await this.deliverProof(enrolled.joined, digestHex, startedAt);
      const refused: void | Error = await signedIn;
      if (refused instanceof Error) throw refused;
      this.apply({ kind: 'joined', joined: enrolled.joined, proof });
    } catch (error) {
      if (!(error instanceof PairingCancelled)) this.fail(error);
    }
  }

  /** Made the primary: the proof goes to the old one through the drop box, whatever the sign-in says. */
  private async deliverProof(joined: Joined, digestHex: string, startedAt: number): Promise<ProofDelivery> {
    if (joined.handoverProof === null) return 'none';
    try {
      await leaveInSlot(this.deps.dropBox, digestHex, 'done', joined.handoverProof, this.deps.timing, startedAt);
      return 'delivered';
    } catch (error) {
      return { undelivered: stopOf(error).detail };
    }
  }

  cancel(): void {
    const state: JoinState = this.current;
    if (!this.moved({ kind: 'failed', stop: 'cancelled', detail: 'cancelled' }) || this.pairing === null) return;
    if (state.step === 'comparing' || state.step === 'waiting') {
      const _ended: Promise<void | undefined> = this.deps.agent.decline(this.pairing.pairingId).catch((): undefined => undefined);
    }
  }
}
