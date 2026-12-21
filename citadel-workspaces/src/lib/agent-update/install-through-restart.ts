/**
 * The agent's install as the update's press sees it (lib/update/run-update.ts): asked through the
 * window's one restart (restart-controller.ts), and settled when that restart ends, as the new
 * version or with its reason. The page knowing the agent's absence is the install
 * (restart-phase.ts) is why it goes through the controller.
 *
 * An agent that came back has lost its sessions (it keeps them in memory), and the browser hands
 * them back (mobile-onboarding/hand-kept-sessions-back.ts). The install is not called done until
 * that has settled, so "installed" is never said, and the page never reloaded, over a hand-back
 * half made. One that could not be made does not fail the install: the agent is updated, and an
 * account that did not come back is reported as signed out in the usual place.
 */
import { debugLog } from '@/lib/debug-config';
import type { AgentInstaller } from '@/lib/update/agent-side';
import type { AgentInstalled } from '@/lib/update/run-update';
import { restartPhase, restartToUpdate, type RestartPorts } from './restart-controller';
import type { RestartPhase } from './restart-flow';

export const PUT_AWAY: string = 'The update was put away before the agent came back.';

/** Resolves once the sessions are back with the agent, or cannot be; what it resolves with is for the log. */
export type SessionsBack = () => Promise<unknown>;

function outcome(phase: RestartPhase): AgentInstalled | null {
  if (phase.kind === 'updated') return { ok: true };
  if (phase.kind === 'failed') return { ok: false, message: phase.message };
  return phase.kind === 'idle' ? { ok: false, message: PUT_AWAY } : null;
}

function ended(): Promise<AgentInstalled> {
  return new Promise<AgentInstalled>((resolve: (o: AgentInstalled) => void): void => {
    let stop: (() => void) | null = null;
    const settle = (): void => {
      const now: AgentInstalled | null = outcome(restartPhase.get());
      if (now === null) return;
      stop?.();
      resolve(now);
    };
    stop = restartPhase.subscribe(settle);
    settle();
  });
}

export function installThroughRestart(ports: RestartPorts, sessionsBack: SessionsBack): AgentInstaller {
  return async (version: string, from: string): Promise<AgentInstalled> => {
    restartToUpdate(version, from, ports);
    const installed: AgentInstalled = await ended();
    if (!installed.ok) return installed;
    await sessionsBack().then(
      (back: unknown): void => debugLog('AgentUpdate', 'sessions after the update', back),
      (error: unknown): void => console.warn('[agent-update] the accounts could not be handed back after the update', error),
    );
    return installed;
  };
}
