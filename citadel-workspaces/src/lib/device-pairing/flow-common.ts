/**
 * What both pairing flows share: why a pairing stopped, and waiting on a drop box slot that
 * the other device has not written yet.
 */
import { AgentRefusal } from './agent-ask';
import { DropBoxRefusal, type DropBox, type PairingSlot } from './drop-box';
import { PairingCodeRefusal } from './pairing-code';

export type PairingStop =
  | 'codes-differ' | 'cancelled' | 'expired'
  | 'not-a-pairing-code' | 'other-workspace' | 'already-used'
  | 'busy' | 'too-large' | 'unreachable' | 'refused' | 'agent'
  | 'policy-needs-key' | 'signed-in-elsewhere'
  /** The old primary's agent did not accept the new primary's proof. */
  | 'proof-refused';

/** The flow's clock and pace, given explicitly by whoever runs it. */
export interface PairingTiming {
  /** How often an empty slot is looked at again. */
  pollMs: number;
  /** How long a pairing may wait on the other device in all (the drop box keeps it 10 minutes). */
  deadlineMs: number;
  now: () => number;
  wait: (ms: number) => Promise<void>;
}

/** The pairing ran out of time: the drop box has forgotten it, or soon will. */
export class PairingExpired extends Error {
  constructor() {
    super('the other device did not answer in time');
    this.name = 'PairingExpired';
  }
}

export class PairingCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'PairingCancelled';
  }
}

export function stopOf(error: unknown): { stop: PairingStop; detail: string } {
  const detail: string = error instanceof Error ? error.message : String(error);
  if (error instanceof PairingCancelled) return { stop: 'cancelled', detail };
  if (error instanceof PairingExpired) return { stop: 'expired', detail };
  if (error instanceof PairingCodeRefusal) return { stop: error.problem, detail };
  if (error instanceof DropBoxRefusal) return { stop: error.problem === 'already-written' ? 'already-used' : error.problem, detail };
  if (error instanceof AgentRefusal) return { stop: error.kind === 'refused' ? 'agent' : error.kind, detail };
  return { stop: 'agent', detail };
}

/**
 * The slot's body once the other device has written it. An empty slot is looked at again
 * every `pollMs`, a busy drop box after the wait it asked for, until `deadlineMs` has passed
 * since `startedAt`. `cancelled` is asked before every look.
 */
export async function awaitSlot(
  dropBox: DropBox, digestHex: string, slot: PairingSlot, timing: PairingTiming, startedAt: number, cancelled: () => boolean,
): Promise<Uint8Array> {
  for (;;) {
    if (cancelled()) throw new PairingCancelled();
    if (timing.now() - startedAt > timing.deadlineMs) throw new PairingExpired();
    let pause: number = timing.pollMs;
    try {
      const body: Uint8Array | null = await dropBox.take(digestHex, slot);
      if (body !== null) return body;
    } catch (error) {
      if (!(error instanceof DropBoxRefusal) || error.problem !== 'busy') throw error;
      pause = Math.max(timing.pollMs, (error.retryAfterS ?? 0) * 1000);
    }
    await timing.wait(pause);
  }
}

/**
 * Writes `body` to the slot, after the wait a busy drop box asks for, until `deadlineMs` has
 * passed since `startedAt`. Any other refusal is thrown as it came.
 */
export async function leaveInSlot(
  dropBox: DropBox, digestHex: string, slot: PairingSlot, body: Uint8Array, timing: PairingTiming, startedAt: number,
): Promise<void> {
  for (;;) {
    if (timing.now() - startedAt > timing.deadlineMs) throw new PairingExpired();
    try {
      await dropBox.put(digestHex, slot, body);
      return;
    } catch (error) {
      if (!(error instanceof DropBoxRefusal) || error.problem !== 'busy') throw error;
      await timing.wait(Math.max(timing.pollMs, (error.retryAfterS ?? 0) * 1000));
    }
  }
}
