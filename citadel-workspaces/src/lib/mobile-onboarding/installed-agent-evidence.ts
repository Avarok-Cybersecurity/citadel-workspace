/**
 * When no installed-agent candidate answered on a computer: start the in-page agent, or ask the
 * person first? (memory: takeover-bounce-resumed-from; the owner's "option 3".)
 *
 * The in-page agent takes the accounts over from the browser's copy. Against a desktop agent that
 * is still running but that this page cannot reach (a certificate hash gone stale, the browser's
 * local-network permission unanswered or refused, an agent that hung), that takeover cannot hold:
 * the desktop agent's own reconnect takes each account back within a second, and the page's agent
 * is then refused on every retry. So where the page has evidence a desktop agent lives on this
 * machine, it does not take over by itself; it says what to do (the connection dialog's menu-bar-recovery state),
 * and takes over only when the person chooses the browser (recoverAgent.useBrowser in agent-setup-copy.ts).
 *
 * Evidence, any of:
 * - an installed agent has answered a dial from this browser before (idb-hash-store.ts). The
 *   store's lease holder alone is not enough: a browser whose agent claimed the accounts while the
 *   installed agent restarted, and whose mirrors were then refused, still names itself, and so
 *   started unasked again at every restart (the shortcut below reads the same thing);
 * - this browser holds certificate hashes an installed agent announced (hash-store.ts);
 * - the browser's agent store names the installed agent as the last writer (its lease holder).
 * The loopback permission alone is not evidence: a first visit on Chrome reads `prompt` with no
 * agent installed anywhere, and must still start the in-page agent at once.
 *
 * Pure, total, one row per case (installed-agent-evidence.test.ts).
 */

import type { AgentMode } from './agent-mode';

export type LastStoreWriter = 'installed-agent' | 'in-page-agent' | 'none';

/**
 * The store's last writer when the page already knows it, null when the store must be read. A page
 * whose last ready transport was its in-page agent knows: only a page bound to the installed agent
 * renews that agent's lease in this browser's store (MIRROR_INSTALLED_AGENT_EVERY_MS), so the lease
 * is the in-page agent's. Reading it would start a second agent, a standby, beside the replacement
 * of a stopped one.
 */
export function leaseHolderKnownFrom(lastReady: AgentMode): LastStoreWriter | null {
  return lastReady === 'worker' ? 'in-page-agent' : null;
}

export interface InstalledAgentEvidence {
  /** An installed agent answered on this browser at some time. */
  readonly answeredHere: boolean;
  readonly storedHashes: boolean;
  readonly leaseHolder: LastStoreWriter;
  /** The person chose the browser on this page (recoverAgent.useBrowser). */
  readonly personChoseTheBrowser: boolean;
}

export type UnansweredDecision = 'start-in-page-agent' | 'ask-the-person';

/**
 * What the evidence says before the grace (agent-presence.ts). `ask-the-person`: a silent agent is
 * waited out, then the in-page agent starts. `never-by-itself`: not then either, since this browser's
 * copy stopped being kept current when it was given away (given-copy.ts).
 */
export type UnansweredEvidence = UnansweredDecision | 'never-by-itself';

export function decideWithoutAnInstalledAgent(e: InstalledAgentEvidence): UnansweredDecision {
  if (e.personChoseTheBrowser) return 'start-in-page-agent';
  if (e.answeredHere || e.storedHashes) return 'ask-the-person';
  switch (e.leaseHolder) {
    case 'installed-agent':
      return 'ask-the-person';
    case 'in-page-agent':
    case 'none':
      return 'start-in-page-agent';
  }
}
