/**
 * Approving a new device, on a device that holds the account's identity: scan its code, take
 * its offer from the drop box, answer it, and, only once the person says both screens show the
 * same six digits, seal the grant and leave it in the drop box.
 *
 * `approveStep` is the whole of what may happen next, as a pure function; `ApproveFlow` runs
 * it against the agent and the drop box it is given. A step that does not fit the state (a
 * second scan, a confirm before the codes are shown, a confirm after a "no") is refused and
 * changes nothing.
 *
 * A handover ends only on the new primary's proof: after the grant, the flow waits for the proof
 * in the drop box's `done` slot and hands it to the agent, which gives up the root only if it
 * verifies. No proof in time, or one the agent refuses, keeps the root on this device.
 */
import type { DropBox } from './drop-box';
import type { ApproveAnswer, ApprovingAgent, SealedGrant } from './pairing-agent';
import { readPairingCode, PairingCodeRefusal, type PairingCode } from './pairing-code';
import { AgentRefusal } from './agent-ask';
import { awaitSlot, leaveInSlot, PairingExpired, stopOf, type PairingStop, type PairingTiming } from './flow-common';

export type ApproveState =
  | { step: 'scanning' }
  | { step: 'fetching' }
  /** `signInWindow`: the app a sign-in window signs in for; null for a device. */
  | { step: 'comparing'; pairingId: string; shortCode: string; deviceLabel: string; signInWindow: string | null }
  | { step: 'sealing'; pairingId: string }
  | { step: 'sent'; pairingId: string; deviceIdHex: string }
  | { step: 'awaiting-proof'; pairingId: string; deviceIdHex: string }
  | { step: 'handed-over'; deviceIdHex: string }
  /** A handover that did not finish: the root stays on this device. */
  | { step: 'kept'; stop: PairingStop; detail: string }
  | { step: 'stopped'; stop: PairingStop; detail: string };

export type ApproveEvent =
  | { kind: 'scanned' }
  | { kind: 'answered'; pairingId: string; shortCode: string; deviceLabel: string; signInWindow: string | null }
  | { kind: 'codes-match' }
  | { kind: 'codes-differ' }
  | { kind: 'sealed'; deviceIdHex: string; handover: boolean }
  | { kind: 'proof-accepted' }
  | { kind: 'failed'; stop: PairingStop; detail: string };

/** The state after `event`, or null when `event` cannot happen in `state`. */
export function approveStep(state: ApproveState, event: ApproveEvent): ApproveState | null {
  if (event.kind === 'failed') {
    if (state.step === 'awaiting-proof') return { step: 'kept', stop: event.stop, detail: event.detail };
    return state.step === 'comparing' || state.step === 'scanning' || state.step === 'fetching' || state.step === 'sealing'
      ? { step: 'stopped', stop: event.stop, detail: event.detail } : null;
  }
  switch (state.step) {
    case 'scanning': return event.kind === 'scanned' ? { step: 'fetching' } : null;
    case 'fetching': return event.kind === 'answered' ? { step: 'comparing', pairingId: event.pairingId, shortCode: event.shortCode, deviceLabel: event.deviceLabel, signInWindow: event.signInWindow } : null;
    case 'comparing':
      if (event.kind === 'codes-match') return { step: 'sealing', pairingId: state.pairingId };
      if (event.kind === 'codes-differ') return { step: 'stopped', stop: 'codes-differ', detail: 'the codes differ' };
      return null;
    case 'sealing':
      if (event.kind !== 'sealed') return null;
      return { step: event.handover ? 'awaiting-proof' : 'sent', pairingId: state.pairingId, deviceIdHex: event.deviceIdHex };
    case 'awaiting-proof': return event.kind === 'proof-accepted' ? { step: 'handed-over', deviceIdHex: state.deviceIdHex } : null;
    default: return null;
  }
}

export interface ApproveDeps {
  agent: ApprovingAgent;
  dropBox: DropBox;
  /** The origin this page is served from: a code for another site's drop box is refused. */
  ownOrigin: string;
  handover: boolean;
  /** Digests already scanned on this page: the same code is never answered twice. */
  seenDigests: Set<string>;
  /** The pace of every wait on the drop box, a handover's for the new primary's proof among them. */
  timing: PairingTiming;
}

export class ApproveFlow {
  private current: ApproveState = { step: 'scanning' };
  private digestHex: string | null = null;
  private startedAt: number = 0;

  constructor(private readonly deps: ApproveDeps, private readonly onChange: (state: ApproveState) => void) {}

  get state(): ApproveState { return this.current; }

  /**
   * `event`, when it fits the state. One that does not fit arrived after the flow stopped or moved
   * on: the state as it stands is the answer, and a caller that must know asks `moved`.
   */
  private apply(event: ApproveEvent): void {
    const next: ApproveState | null = approveStep(this.current, event);
    if (next === null) return;
    this.current = next;
    this.onChange(next);
  }

  /** Applies `event` and answers whether it moved the flow. */
  private moved(event: ApproveEvent): boolean {
    const before: ApproveState = this.current;
    this.apply(event);
    return this.current !== before;
  }

  private fail(error: unknown): void {
    const { stop, detail } = stopOf(error);
    this.apply({ kind: 'failed', stop, detail });
  }

  /** A scanned or pasted code. False when the flow takes no code now, or has seen this one. */
  async scan(text: string): Promise<boolean> {
    if (this.current.step !== 'scanning') return false;
    let code: PairingCode;
    try {
      code = readPairingCode(text, this.deps.ownOrigin);
    } catch (error) {
      if (error instanceof PairingCodeRefusal && error.problem === 'not-a-pairing-code') return false;
      this.fail(error);
      return true;
    }
    if (this.deps.seenDigests.has(code.digestHex)) {
      this.apply({ kind: 'failed', stop: 'already-used', detail: 'this code was already scanned' });
      return false;
    }
    this.deps.seenDigests.add(code.digestHex);
    this.digestHex = code.digestHex;
    this.startedAt = this.deps.timing.now();
    this.apply({ kind: 'scanned' });
    try {
      const offer: Uint8Array | null = await this.deps.dropBox.take(code.digestHex, 'offer');
      if (offer === null) throw new PairingExpired();
      const answer: ApproveAnswer = await this.deps.agent.begin(code.qrText, offer, this.deps.handover);
      await leaveInSlot(this.deps.dropBox, code.digestHex, 'hello', answer.hello, this.deps.timing, this.startedAt);
      this.apply({ kind: 'answered', pairingId: answer.pairingId, shortCode: answer.shortCode, deviceLabel: answer.deviceLabel, signInWindow: answer.signInWindow });
    } catch (error) {
      this.fail(error);
    }
    return true;
  }

  /** The person's answer to "do these six digits match?". Only a yes seals anything. */
  async answer(codesMatch: boolean): Promise<void> {
    const state: ApproveState = this.current;
    if (state.step !== 'comparing') return;
    if (!codesMatch) {
      this.apply({ kind: 'codes-differ' });
      try { await this.deps.agent.decline(state.pairingId); } catch { /* the pairing is over either way */ }
      return;
    }
    this.apply({ kind: 'codes-match' });
    try {
      const sealed: SealedGrant = await this.deps.agent.confirm(state.pairingId);
      await leaveInSlot(this.deps.dropBox, this.digestHex as string, 'grant', sealed.grant, this.deps.timing, this.startedAt);
      this.apply({ kind: 'sealed', deviceIdHex: sealed.deviceIdHex, handover: this.deps.handover });
    } catch (error) {
      this.fail(error);
      return;
    }
    if (this.current.step === 'awaiting-proof') await this.awaitProof(state.pairingId);
  }

  /** The new primary's proof from the drop box, to the agent; only an accepted one moves the flow. */
  private async awaitProof(pairingId: string): Promise<void> {
    const waiting = (): boolean => this.current.step !== 'awaiting-proof';
    let proof: Uint8Array;
    try {
      proof = await awaitSlot(this.deps.dropBox, this.digestHex as string, 'done', this.deps.timing, this.startedAt, waiting);
    } catch (error) {
      this.fail(error);
      return;
    }
    try {
      await this.deps.agent.handoverComplete(pairingId, proof);
      this.apply({ kind: 'proof-accepted' });
    } catch (error) {
      const { stop, detail } = stopOf(error);
      this.apply({ kind: 'failed', stop: error instanceof AgentRefusal ? 'proof-refused' : stop, detail });
    }
  }

  cancel(): void {
    const state: ApproveState = this.current;
    if (this.moved({ kind: 'failed', stop: 'cancelled', detail: 'cancelled' }) && state.step === 'comparing') {
      const _ended: Promise<void | undefined> = this.deps.agent.decline(state.pairingId).catch((): undefined => undefined);
    }
  }
}
