/**
 * Whether this page is waiting on the person because an installed agent it knows of did not
 * answer (installed-agent-evidence.ts), and what they chose. Read by the connection dialog (its menu-bar-recovery state);
 * written by the page's transport choice (resolve-agent-transport.ts).
 *
 * `choseTheBrowser` lasts for the page's life: the next choice starts the in-page agent.
 */
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { tellLoopbackAsk } from '@/lib/loopback-ask/loopback-ask';
import type { LoopbackProbe } from './transport-choice';

export type RecoveryState = 'none' | 'needed';

export const installedAgentRecovery: ValueStore<RecoveryState> = createValueStore<RecoveryState>('installed-agent-recovery', 'none');

let choseTheBrowser: boolean = false;

export function personChoseTheBrowser(): boolean {
  return choseTheBrowser;
}

export function chooseTheBrowser(): void {
  choseTheBrowser = true;
  installedAgentRecovery.set('none');
}

/** Thrown by the transport choice instead of starting the in-page agent unasked; `probe`: why nothing answered. */
export class InstalledAgentUnreachableError extends Error {
  constructor(readonly probe: LoopbackProbe) {
    super(`${AGENT_SETUP_COPY.recoverAgent.title}: ${AGENT_SETUP_COPY.recoverAgent.sentence}`);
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
  installedAgentRecovery.set('needed');
}
