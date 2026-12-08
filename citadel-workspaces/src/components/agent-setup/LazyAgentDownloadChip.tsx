import { lazy, Suspense, useSyncExternalStore, type ComponentProps, type LazyExoticComponent } from 'react';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { AgentDownloadChip as AgentDownloadChipComponent } from './AgentDownloadChip';

/**
 * The agent download chip for the landing page, loaded only once this page runs the agent itself
 * (agent-mode.ts says 'worker'): a visitor with the installed agent never fetches it, and its
 * popover stays off the landing page's critical path (check-bundle-budget.mjs).
 */
const AgentDownloadChip: LazyExoticComponent<typeof AgentDownloadChipComponent> = lazy(() => import('./AgentDownloadChip').then((m) => ({ default: m.AgentDownloadChip })));

export function LazyAgentDownloadChip(props: ComponentProps<typeof AgentDownloadChipComponent>): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  if (mode !== 'worker') return null;
  return (
    <Suspense fallback={null}>
      <AgentDownloadChip {...props} />
    </Suspense>
  );
}
