import { useSyncExternalStore } from 'react';
import { agentFacts, type AgentFacts } from '@/lib/agent-update/agent-facts';
import { pageTypesHash, typesStep, type TypesStep } from '@/lib/agent-update/types-step';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { updaterSettings, type UpdaterSettings } from '@/lib/agent-update/update-state';

/**
 * Whether the agent and this page were built from the same wire types (types-step.ts), read as
 * soon as the greeting and the WASM client have both said. What is shown about it is the update
 * surface's to decide (lib/update/update-surface.ts): a mismatch is an update to take, and a
 * banner of its own only when it lasts with nothing newer to load.
 */
export function useTypesStep(): TypesStep | null {
  const facts: AgentFacts = useSyncExternalStore(agentFacts.subscribe, agentFacts.get);
  const page: string | null = useSyncExternalStore(pageTypesHash.subscribe, pageTypesHash.get);
  const released: string | null = useSyncExternalStore(releasedAgent.subscribe, releasedAgent.get);
  // The greeting does not name the agent's version; its updater's status does.
  const settings: UpdaterSettings | null = useSyncExternalStore(updaterSettings.subscribe, updaterSettings.get);
  const version: string | undefined = facts.version ?? (settings !== null && settings.current !== '' ? settings.current : undefined);
  return typesStep({ ...facts, version }, page, released);
}
