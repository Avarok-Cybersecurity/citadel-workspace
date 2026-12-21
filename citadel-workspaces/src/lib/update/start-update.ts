/**
 * The press, over the live edges (run-update.ts has the order): the page's newer build is the
 * deploy notice's own accept, the agent's install is whatever the watcher registered
 * (agent-side.ts), and what is still to do is read at the press, so Try again after a failure
 * goes on with what is left.
 */
import { browserSessionStorage, reloadKeepingDrafts } from '@/lib/chat/draft-handoff';
import { getDeployNotice, type DeployNotice } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress, updateProgress } from '@/lib/pwa/update-progress';
import { UPDATED_PILL_MS } from '@/lib/pwa/updated-mark';
import { agentInstaller, agentSide, type AgentInstaller } from './agent-side';
import { runUpdate, type AgentInstalled, type UpdatePlan, type UpdatePorts, type UpdateStarted } from './run-update';
import type { AgentOffer } from './update-surface';

export const NO_INSTALLER: string = 'The agent\'s updater has not loaded in this window yet. Try again in a moment.';

const LIVE_UPDATE_PORTS: UpdatePorts = {
  progress: updateProgress.get,
  tell: tellUpdateProgress,
  installAgent: (version: string, from: string): Promise<AgentInstalled> => {
    const install: AgentInstaller | null = agentInstaller.get();
    return install === null ? Promise.resolve({ ok: false, message: NO_INSTALLER }) : install(version, from);
  },
  takePage: (): void => {
    const notice: DeployNotice | null = getDeployNotice();
    // Gone between the press and here (another window took it): a plain reload loads what it activated.
    reloadKeepingDrafts(browserSessionStorage(), notice !== null ? notice.accept : (): void => window.location.reload());
  },
  after: (ms: number, run: () => void): void => { window.setTimeout(run, ms); },
  doneForMs: UPDATED_PILL_MS,
};

/** What a press would take now: the newer page if one is out, and the agent's version if it has one ready. */
export function planNow(agent?: { version: string; from: string }): UpdatePlan {
  const offer: AgentOffer | null = agentSide.get().offer;
  const ready: UpdatePlan['agent'] = agent ?? (offer !== null && offer.install === 'self' ? { version: offer.version, from: offer.from } : null);
  return { page: getDeployNotice() !== null, agent: ready };
}

/**
 * Take the update: the one thing every "Update", "Reload" and "Try again" does, and what an
 * install nobody pressed for (the idle install, a mismatch) does too. `agent` names a version the
 * caller knows is ready where the surface's offer does not carry it (the Updates tab).
 */
export function startUpdate(agent?: { version: string; from: string }): UpdateStarted {
  return runUpdate(planNow(agent), LIVE_UPDATE_PORTS);
}
