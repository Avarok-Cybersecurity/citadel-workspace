import { lazy, Suspense, useSyncExternalStore, type LazyExoticComponent } from 'react';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { AgentDownloadChip as AgentDownloadChipComponent } from './AgentDownloadChip';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { chipAudience } from './chip-audience';

/**
 * The agent download chip for the landing page, loaded only once this page runs the agent itself
 * (agent-mode.ts says 'worker'): a visitor with the installed agent never fetches it, and its
 * popover stays off the landing page's critical path (check-bundle-budget.mjs).
 */
const AgentDownloadChip: LazyExoticComponent<typeof AgentDownloadChipComponent> = lazy(() => import('./AgentDownloadChip').then((m) => ({ default: m.AgentDownloadChip })));

/**
 * In words on the first screen: three bare icons there read as a stray widget, and their names were
 * only for a screen reader. A phone is offered the desktop app for a computer.
 */
export function LazyAgentDownloadChip({ store }: { store: OnboardingStoreIO }): JSX.Element | null {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  if (mode !== 'worker') return null;
  return (
    <Suspense fallback={null}>
      <AgentDownloadChip store={store} audience={chipAudience(navigator)} layout="row" />
    </Suspense>
  );
}
