/**
 * What both pairing flows share: why a pairing stopped, and waiting on a drop box slot that
 * the other device has not written yet.
 */
import { AgentRefusal } from './agent-ask';
import { DropBoxRefusal, type DropBox, type DropBoxProblem, type PairingSlot } from './drop-box';
import { PairingCodeRefusal } from './pairing-code';

export type PairingStop =
  | 'codes-differ' | 'cancelled' | 'expired'
  | 'not-a-pairing-code' | 'other-workspace' | 'already-used'
  | 'busy' | 'too-large' | 'unreachable' | 'refused' | 'agent'
  | 'no-drop-box' | 'policy-needs-key' | 'signed-in-elsewhere' | 'account-already-here'
  /** The old primary's agent did not accept the new primary's proof. */
  | 'proof-refused';

/** The flow's clock and pace, given explicitly by whoever runs it. */
export interface PairingTiming {
  /** How often an empty slot is looked at again. */
  pollMs: number;
  /** How long a pairing may wait on the other device in all (the drop box keeps it 10 minutes). */
  deadlineMs: number;
  /** How long the connection may stay down before the pairing gives up on it. */
  offlineMs: number;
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
  if (error instanceof AgentRefusal) return { stop: error.kind === 'refused' || error.kind === 'sign-in-needed' ? 'agent' : error.kind, detail };
  return { stop: 'agent', detail };
}

const problemOf = (error: unknown): DropBoxProblem | null => (error instanceof DropBoxRefusal ? error.problem : null);

/** When the connection went down: at the first failed try of a run, not the last good one, since a page sleeps. */
const downAfter = (error: unknown, down: number | null, timing: PairingTiming): number | null =>
  (problemOf(error) === 'unreachable' ? down ?? timing.now() : null);

/** How long to wait before trying again after `error`; thrown as it came when waiting cannot help. */
function pauseAfter(error: unknown, down: number | null, timing: PairingTiming): number {
  if (error instanceof DropBoxRefusal && error.problem === 'busy') return Math.max(timing.pollMs, (error.retryAfterS ?? 0) * 1000);
  if (down !== null && timing.now() - down < timing.offlineMs) return timing.pollMs;
  throw error;
}

/**
 * The slot's body once the other device has written it. An empty slot is looked at again
 * every `pollMs`, a busy drop box after the wait it asked for, until `deadlineMs` has passed
 * since `startedAt`. A connection that drops is tried again until it has been down `offlineMs`:
 * a phone changes networks, and its page sleeps, while the person reads the other screen.
 * `cancelled` is asked before every look.
 */
export async function awaitSlot(
  dropBox: DropBox, digestHex: string, slot: PairingSlot, timing: PairingTiming, startedAt: number, cancelled: () => boolean,
): Promise<Uint8Array> {
  let down: number | null = null;
  for (;;) {
    if (cancelled()) throw new PairingCancelled();
    if (timing.now() - startedAt > timing.deadlineMs) throw new PairingExpired();
    let pause: number = timing.pollMs;
    try {
      const body: Uint8Array | null = await dropBox.take(digestHex, slot);
      if (body !== null) return body;
      down = null;
    } catch (error) {
      down = downAfter(error, down, timing);
      pause = pauseAfter(error, down, timing);
    }
    await timing.wait(pause);
  }
}

/**
 * Writes `body` to the slot, after the wait a busy drop box asks for and across a dropped
 * connection as `awaitSlot` is, until `deadlineMs` has passed since `startedAt`. A write whose
 * answer was lost may have been stored: the slot being written then is that write. Any other
 * refusal is thrown as it came.
 */
export async function leaveInSlot(
  dropBox: DropBox, digestHex: string, slot: PairingSlot, body: Uint8Array, timing: PairingTiming, startedAt: number,
): Promise<void> {
  let down: number | null = null;
  let unanswered: boolean = false;
  for (;;) {
    if (timing.now() - startedAt > timing.deadlineMs) throw new PairingExpired();
    try {
      await dropBox.put(digestHex, slot, body);
      return;
    } catch (error) {
      if (unanswered && problemOf(error) === 'already-written') return;
      down = downAfter(error, down, timing);
      unanswered ||= down !== null;
      await timing.wait(pauseAfter(error, down, timing));
    }
  }
}
