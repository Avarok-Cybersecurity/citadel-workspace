import { lazy, Suspense, type LazyExoticComponent } from 'react';
import { getDeployNotice } from '@/lib/pwa/deploy-notice';
import { dismissedAgentVersion } from '@/lib/update/agent-side';
import { startUpdate } from '@/lib/update/start-update';
import type { UpdateSurface } from '@/lib/update/update-surface';
import { UpdateOfferBanner } from './UpdateOfferBanner';

// The two rows only an agent's facts can raise, which arrive with the lazily loaded watcher: off
// the landing page's critical path (check-bundle-budget), with the words they say.
const UpdateAgentRow: LazyExoticComponent<typeof import('./UpdateAgentRow').UpdateAgentRow> =
  lazy(() => import('./UpdateAgentRow').then((m) => ({ default: m.UpdateAgentRow })));

/**
 * The update surface, drawn: exactly one row in the banner stack, whatever is newer
 * (lib/update/update-surface.ts decides which). Nothing for `none`.
 */
export function UpdateSurfaceRow({ surface }: { surface: UpdateSurface }): JSX.Element | null {
  switch (surface.kind) {
    case 'none':
      return null;
    case 'offer': {
      const agentOnly: string | null = surface.page === null && !surface.required && surface.agent !== null ? surface.agent.version : null;
      return (
        <UpdateOfferBanner page={surface.page} agent={surface.agent} onPress={(): void => { startUpdate(); }}
          onLater={agentOnly === null ? undefined : (): void => dismissedAgentVersion.set(agentOnly)} />
      );
    }
    case 'running':
      // The press's own view; what was pressed is in the progress, and Try again reads what is left.
      return <UpdateOfferBanner page={getDeployNotice()?.reason ?? null} agent={null} onPress={(): void => { startUpdate(); }} />;
    case 'agent-download':
    case 'incompatible':
      return <Suspense fallback={null}><UpdateAgentRow surface={surface} /></Suspense>;
  }
}
