/**
 * The transport choice's answer when a computer's installed-agent candidates did not answer:
 * dial again through the grace an agent that is not running gets (agent-presence.ts), then start
 * the in-page agent, or ask the person where the browser, not silence, is in the way.
 *
 * While this waits the page's transport is still being chosen, so a request made meanwhile (a
 * sign-in, a setting) waits for it rather than failing (agent-request-queue.ts).
 *
 * Pure over its candidates, evidence and clock (SBIO).
 */
import { verdictWhenUnanswered, type PresenceTiming, type UnansweredVerdict } from './agent-presence';
import type { PresenceTracker } from './agent-presence-store';
import type { UnansweredDecision, UnansweredEvidence } from './installed-agent-evidence';
import { AgentRestartingError } from './installed-agent-recovery';
import type { Clock } from './installed-agent-writer';
import { runCandidates, type CandidateRun, type TransportCandidate } from './transport-candidates';

export interface GraceDeps {
  readonly presence: PresenceTracker;
  readonly timing: PresenceTiming;
  readonly clock: Clock;
}

export interface UnansweredDeps {
  /** Every way this page may reach an agent, in order; tried only on a computer that could run either. */
  readonly candidates: readonly TransportCandidate[];
  /** Asked only when a computer's installed-agent candidates did not answer (installed-agent-evidence.ts). */
  readonly unanswered: () => Promise<UnansweredEvidence>;
  /** Whether an update this page started is restarting the agent (restart-phase.ts): silence is then expected. */
  readonly agentRestarting: () => boolean;
  /** How long a known installed agent's silence is waited out before the in-page agent starts. */
  readonly grace: GraceDeps;
}

export interface Settled {
  /** The last run: its winner is what the choice opens on. */
  readonly run: CandidateRun;
  readonly unanswered: UnansweredDecision;
}

/** From the choice's first run of every candidate, until it answers or is decided. */
export async function settleUnanswered(first: CandidateRun, deps: UnansweredDeps): Promise<Settled> {
  const { presence, timing, clock } = deps.grace;
  let run: CandidateRun = first;
  // Read once: it is this browser's records, which a few seconds of grace do not change, and reading
  // the store's lease while this page's own standby holds it is said as an error each time.
  let evidence: UnansweredEvidence | null = null;
  for (;;) {
    presence.observe({ kind: 'dialled', result: run.installed, atMs: clock.now() });
    if (run.installed === 'answers') return { run, unanswered: 'start-in-page-agent' };
    // Not a permission still to be asked: that is no restart, and the page names it (recoveryNeeded).
    if (run.installed !== 'permission-not-asked' && deps.agentRestarting()) throw new AgentRestartingError();
    evidence ??= await deps.unanswered();
    const verdict: UnansweredVerdict = verdictWhenUnanswered(presence.get(), run.installed, evidence, clock.now(), timing);
    switch (verdict.kind) {
      case 'ask-the-person':
        return { run, unanswered: 'ask-the-person' };
      case 'start-in-page-agent':
        if (verdict.afterGrace) presence.observe({ kind: 'gave-up' });
        return { run, unanswered: 'start-in-page-agent' };
      case 'wait':
        await clock.sleep(verdict.ms);
        run = await runCandidates(deps.candidates, 'any');
    }
  }
}
