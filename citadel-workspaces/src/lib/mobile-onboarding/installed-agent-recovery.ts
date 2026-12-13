/**
 * Whether this page is waiting on the person because an installed agent it knows of did not
 * answer (installed-agent-evidence.ts), and what they chose. Read by the connection dialog (its menu-bar-recovery state);
 * written by the page's transport choice (resolve-agent-transport.ts).
 *
 * `choseTheBrowser` lasts for the page's life: the next choice starts the in-page agent.
 */
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { createValueStore, type ValueStore } from '@/lib/value-store';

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

/** Thrown by the transport choice instead of starting the in-page agent unasked. */
export class InstalledAgentUnreachableError extends Error {
  constructor() {
    super(`${AGENT_SETUP_COPY.recoverAgent.title}: ${AGENT_SETUP_COPY.recoverAgent.sentence}`);
    this.name = 'InstalledAgentUnreachableError';
  }
}
