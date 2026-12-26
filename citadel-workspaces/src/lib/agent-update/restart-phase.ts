/**
 * The window's one "Restart to update", as a store (restart-flow.ts holds its phases). Its own
 * module, apart from the controller that drives it (restart-controller.ts), so the socket layer
 * can ask whether a restart is under way without importing the requests the controller sends.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { RestartPhase } from './restart-flow';

export const restartPhase: ValueStore<RestartPhase> = createValueStore<RestartPhase>('agent-restart', { kind: 'idle' });

/** Whether this page asked the agent to install an update and is waiting for it to come back. */
export function agentRestartUnderway(): boolean {
  return restartPhase.get().kind === 'restarting';
}
