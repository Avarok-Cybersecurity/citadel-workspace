import { useSyncExternalStore } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DeployNoticeReason } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress, updateProgress, updateView, type UpdateView } from '@/lib/pwa/update-progress';
import type { AgentOffer } from '@/lib/update/update-surface';
import { useGlideHeight, type GlideHeight } from '@/components/first-screen/use-glide-height';
import { KeptNote, useUpdateNote } from './KeptNote';
import { UpdateProgressView } from './UpdateProgressView';
import '@/styles/update-banner.css';

const TITLE: Record<DeployNoticeReason, string> = {
  waiting: 'Update available',
  deployed: 'Update available',
  'activated-elsewhere': 'Updated in another window',
  stale: 'This tab is out of date',
};

export interface UpdateOfferBannerProps {
  /** How the newer page build was found; null when only the agent has an update. */
  page: DeployNoticeReason | null;
  /** The agent version the same press installs; null when the agent has none ready. */
  agent: AgentOffer | null;
  /** Take everything offered (lib/update/start-update.ts); also what Try again does. */
  onPress: () => void;
  /** Put an agent-only offer off; absent where the offer cannot be put off (a newer page). */
  onLater?: () => void;
}

function Offer({ page, agent }: { page: DeployNoticeReason | null; agent: AgentOffer | null }): JSX.Element {
  const kept: JSX.Element = <KeptNote kept={<span className="max-sm:hidden"> and unsent messages are kept</span>} />;
  if (page === null) {
    return <span><strong className="font-semibold">Citadel Agent {agent?.version} is available</strong>. {kept}</span>;
  }
  if (agent !== null) {
    return <span><strong className="font-semibold">Update available</strong>. Citadel Agent {agent.version} and this page update together. {kept}</span>;
  }
  return <span><strong className="font-semibold">{TITLE[page]}</strong>. Reload to continue. {kept}</span>;
}

/**
 * The one update banner (owner-approved 2026-12-14, one press since 2026-12-20): a newer page, a
 * newer agent, or both, behind a single button. It stays until taken where a newer page is out;
 * an agent-only offer can be put off.
 *
 * The reassurance in the copy is what makes the press safe: sessions live in the agent and come
 * back to it after its restart, and drafts are carried across the reload (draft-handoff). While a
 * message is unsent, the copy says that instead (KeptNote).
 *
 * Pressed, it does not grey out: it glides from 44 to 120 px (a 150 px top sheet on a phone; taller
 * only for a failure whose reason needs the lines) into a green glass with one bar (lib/pwa/update-progress.ts), measured only where real bytes are
 * counted. A failure turns it amber, with Try again, which goes on from where it stopped. The
 * glide follows the content's measured height (use-glide-height.ts); the motion tiers are
 * update-banner.css's.
 */
export function UpdateOfferBanner({ page, agent, onPress, onLater }: UpdateOfferBannerProps): JSX.Element {
  const view: UpdateView = updateView(useSyncExternalStore(updateProgress.subscribe, updateProgress.get));
  const glide: GlideHeight = useGlideHeight();
  const unsent: boolean = useUpdateNote() !== null;
  const both: boolean = page !== null && agent !== null;
  return (
    <div role="status" aria-live="polite" data-testid="deploy-banner" data-reason={page ?? 'agent'}
      data-open={view.open ? '' : undefined} data-failed={view.failed ? '' : undefined}
      className="update-banner relative overflow-hidden text-[14px]" style={glide.height === null ? undefined : { height: glide.height }}>
      <div className="update-glow" aria-hidden="true" />
      <div ref={glide.inner} className="relative">
        {view.open ? (
          <div className={`update-open flex items-center ${view.why === null && !unsent ? 'h-[120px] max-sm:h-[150px]' : 'min-h-[120px] py-[12px] max-sm:min-h-[150px]'}`}>
            <UpdateProgressView view={view} retry={onPress} close={(): void => tellUpdateProgress({ kind: 'reset' })} />
          </div>
        ) : (
          <div className="flex min-h-[44px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-[6px]">
            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <Offer page={page} agent={agent} />
            <Button size="sm" variant="secondary" data-testid="deploy-reload" className="max-sm:min-h-[44px]" onClick={onPress}>
              {page !== null && !both ? 'Reload' : 'Update'}
            </Button>
            {onLater !== undefined && (
              <Button size="sm" variant="ghost" data-testid="update-later" className="max-sm:min-h-[44px]" onClick={onLater}>Later</Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
