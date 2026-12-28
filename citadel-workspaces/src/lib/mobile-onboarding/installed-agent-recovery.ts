/**
 * Whether this page is waiting on the person because an installed agent it knows of did not
 * answer (installed-agent-evidence.ts), and what they chose. Read by the connection dialog (its menu-bar-recovery state);
 * written by the page's transport choice (resolve-agent-transport.ts).
 *
 * `choseTheBrowser` lasts for the page's life, or until the accounts are given to an installed agent
 * for good (given-copy.ts): the next choice starts the in-page agent.
 */
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { NOT_REACHABLE_SENTENCE, NOT_REACHABLE_TITLE, REFUSED_SENTENCE, REFUSED_TITLE } from '@/lib/connection-states/agent-pill';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { tellLoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import type { BrowserCopy } from './claim-guard';
import type { LoopbackProbe } from './transport-choice';

/**
 * `needed`: the browser refused the dial, so the agent may well run. `waiting`: it is away, and this
 * browser's copy is not to go on by itself (given-copy.ts); the page keeps dialling. `refused`: an
 * agent runs here and turned this page away (agent-refusal.ts); the page keeps dialling.
 */
export type RecoveryState = 'none' | 'needed' | 'waiting' | 'refused';

export const installedAgentRecovery: ValueStore<RecoveryState> = createValueStore<RecoveryState>('installed-agent-recovery', 'none');

/**
 * How old this browser's copy of the accounts is, as last read when no installed agent answered
 * (claim-guard.ts). The connection dialog warns of a stale one beside its take-over button (recoverAgent.useBrowser).
 */
export const browserCopyAge: ValueStore<BrowserCopy> = createValueStore<BrowserCopy>('browser-copy-age', { kind: 'unknown' });

let choseTheBrowser: boolean = false;

export function personChoseTheBrowser(): boolean {
  return choseTheBrowser;
}

export function chooseTheBrowser(): void {
  const copy: BrowserCopy = browserCopyAge.get();
  // Never quiet: the takeover from a stale copy is what replaces newer records with older ones.
  if (copy.kind === 'stale' || copy.kind === 'given') console.error(`[handover] this browser's agent was chosen over a copy last brought up to date ${Math.round(copy.lapsedAgoMs / 60_000)} minutes ago`);
  choseTheBrowser = true;
  installedAgentRecovery.set('none');
}

export function theChoiceIsSpent(): void {
  choseTheBrowser = false;
}

/** What to do about it, by why nothing answered: Chrome's permission is not the menu bar's to give. */
function wayOn(probe: LoopbackProbe): string {
  switch (probe) {
    case 'permission-not-asked':
      return `${AGENT_SETUP_COPY.loopback.promptHeading}: ${AGENT_SETUP_COPY.loopback.promptBody}`;
    case 'blocked-by-browser':
      return `${AGENT_SETUP_COPY.loopback.deniedHeading}: ${AGENT_SETUP_COPY.loopback.deniedBody}`;
    case 'silent':
      return `${NOT_REACHABLE_TITLE}: ${NOT_REACHABLE_SENTENCE}`;
    case 'not-yours':
      return `${REFUSED_TITLE}: ${REFUSED_SENTENCE}`;
    case 'not-probed':
    case 'answers':
    case 'not-allowed-here':
      return `${AGENT_SETUP_COPY.recoverAgent.title}: ${AGENT_SETUP_COPY.recoverAgent.sentence}`;
  }
}

/** Thrown by the transport choice instead of starting the in-page agent unasked; `probe`: why nothing answered. */
export class InstalledAgentUnreachableError extends Error {
  constructor(readonly probe: LoopbackProbe) {
    super(wayOn(probe));
    this.name = 'InstalledAgentUnreachableError';
  }
}

/**
 * Thrown by the transport choice while an update this page started restarts the agent
 * (restart-phase.ts): the agent is expected back, so the page keeps trying and says it is updating.
 */
export class AgentRestartingError extends Error {
  constructor() {
    super('Citadel Agent is restarting to finish its update.');
    this.name = 'AgentRestartingError';
  }
}

/**
 * The page now waits on the person. Where nothing was dialled because Chrome's local-network
 * permission reads `prompt`, the way on is Chrome's Allow, not the menu bar: the ask store is told,
 * so the "Allow access to Citadel Agent" step shows even after an earlier dial had answered.
 */
export function recoveryNeeded(error: InstalledAgentUnreachableError): void {
  if (error.probe === 'permission-not-asked') tellLoopbackAsk({ kind: 'not-asked' });
  if (error.probe === 'silent') installedAgentRecovery.set('waiting');
  else installedAgentRecovery.set(error.probe === 'not-yours' ? 'refused' : 'needed');
}
