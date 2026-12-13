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
 * Evidence, either of:
 * - this browser holds certificate hashes an installed agent announced (hash-store.ts);
 * - the browser's agent store names the installed agent as the last writer (its lease holder).
 * The loopback permission alone is not evidence: a first visit on Chrome reads `prompt` with no
 * agent installed anywhere, and must still start the in-page agent at once.
 *
 * Pure, total, one row per case (installed-agent-evidence.test.ts).
 */

export type LastStoreWriter = 'installed-agent' | 'in-page-agent' | 'none';

export interface InstalledAgentEvidence {
  readonly storedHashes: boolean;
  readonly leaseHolder: LastStoreWriter;
  /** The person chose the browser on this page (recoverAgent.useBrowser). */
  readonly personChoseTheBrowser: boolean;
}

export type UnansweredDecision = 'start-in-page-agent' | 'ask-the-person';

export function decideWithoutAnInstalledAgent(e: InstalledAgentEvidence): UnansweredDecision {
  if (e.personChoseTheBrowser) return 'start-in-page-agent';
  if (e.storedHashes) return 'ask-the-person';
  switch (e.leaseHolder) {
    case 'installed-agent':
      return 'ask-the-person';
    case 'in-page-agent':
    case 'none':
      return 'start-in-page-agent';
  }
}
