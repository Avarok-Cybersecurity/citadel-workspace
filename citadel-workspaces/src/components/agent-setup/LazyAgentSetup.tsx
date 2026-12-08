import { lazy, Suspense, type ComponentProps, type LazyExoticComponent } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import type { AgentSetup as AgentSetupComponent } from './AgentSetup';

/**
 * The agent's download and run instructions, loaded when a surface that shows them opens: the
 * landing page carries the dialog that hosts them, not their per-platform copy and controls.
 */
const AgentSetup: LazyExoticComponent<typeof AgentSetupComponent> = lazy(() => import('./AgentSetup').then((m) => ({ default: m.AgentSetup })));

export function LazyAgentSetup(props: ComponentProps<typeof AgentSetupComponent>): JSX.Element {
  return (
    <Suspense fallback={<div role="status" aria-label="Loading the agent's download" className="space-y-2"><Skeleton className="h-[44px] w-full" /><Skeleton className="h-4 w-2/3" /></div>}>
      <AgentSetup {...props} />
    </Suspense>
  );
}
