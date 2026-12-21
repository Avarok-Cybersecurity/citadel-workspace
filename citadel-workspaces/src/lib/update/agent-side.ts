/**
 * The agent's side of the update surface (update-surface.ts), as three small stores the banner
 * stack reads. The watcher that fills them (components/agent-update/AgentUpdateWatcher.tsx) is
 * loaded lazily with the updater's requests, which the landing page's budget has no room for; the
 * stack itself imports only this.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { AgentInstalled } from './run-update';
import { NO_AGENT_SIDE, type AgentSide } from './update-surface';

export const agentSide: ValueStore<AgentSide> = createValueStore<AgentSide>('update-agent-side', NO_AGENT_SIDE);

/** The agent version the person put off with "Later"; this window only, until it reloads. */
export const dismissedAgentVersion: ValueStore<string | null> = createValueStore<string | null>('update-dismissed-agent', null);

/** Asks the agent to install a version and follows it to an outcome (restart-controller.ts). */
export type AgentInstaller = (version: string, from: string) => Promise<AgentInstalled>;

/** Null until the watcher has loaded: there is no agent offer to press before then. */
export const agentInstaller: ValueStore<AgentInstaller | null> = createValueStore<AgentInstaller | null>('update-agent-installer', null);

/** Field by field, so a watcher that reads the same facts again does not wake the stack. */
export function sameAgentSide(a: AgentSide, b: AgentSide): boolean {
  const offerSame: boolean = a.offer === b.offer || (a.offer !== null && b.offer !== null
    && a.offer.version === b.offer.version && a.offer.from === b.offer.from
    && a.offer.install === b.offer.install && a.offer.downloadUrl === b.offer.downloadUrl);
  return offerSame && a.version === b.version && a.released === b.released && a.restarting === b.restarting
    && a.compat === b.compat && a.mismatchSince === b.mismatchSince && a.onAgentPage === b.onAgentPage;
}
