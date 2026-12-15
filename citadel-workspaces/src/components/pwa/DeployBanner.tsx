import { useSyncExternalStore } from 'react';
import { AlertTriangle, Check, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getDeployNotice, subscribeDeployNotice, type DeployNotice } from '@/lib/pwa/deploy-notice';
import { browserSessionStorage, reloadKeepingDrafts } from '@/lib/chat/draft-handoff';
import { tellUpdateProgress, updateProgress, updateView, UPDATE_STEPS, type StepMark, type UpdateStep, type UpdateView } from '@/lib/pwa/update-progress';
import { useGlideHeight, type GlideHeight } from '@/components/first-screen/use-glide-height';
import '@/styles/update-banner.css';

/** The deploy notice, for the top banner stack to show. */
export function useDeployNotice(): DeployNotice | null {
  return useSyncExternalStore(subscribeDeployNotice, getDeployNotice);
}

const TITLE: Record<DeployNotice['reason'], string> = {
  waiting: 'Update available',
  deployed: 'Update available',
  'activated-elsewhere': 'Updated in another window',
  stale: 'This tab is out of date',
};

const STEP_NAME: Readonly<Record<UpdateStep, string>> = { download: 'Download', install: 'Install', apply: 'Apply', reload: 'Reload' };
export const UPDATE_KEEP_LINE: string = 'You stay signed in. Unsent messages are kept.';
export const UPDATE_FAILED_LINE: string = 'Check your connection, then try again. Nothing was lost.';

function Steps({ steps }: { steps: UpdateView['steps'] }): JSX.Element {
  return (
    <ol className="update-steps m-0 flex list-none flex-wrap items-center gap-x-[16px] gap-y-[4px] p-0 text-[13px]">
      {UPDATE_STEPS.map((step: UpdateStep) => {
        const mark: StepMark = steps[step];
        return (
          <li key={step} className="update-step flex items-center gap-[6px]" data-step={step} data-mark={mark} aria-current={mark === 'now' ? 'step' : undefined}>
            <i className="update-step-dot" aria-hidden="true">{mark === 'done' && <Check className="h-[10px] w-[10px]" strokeWidth={3} />}</i>
            {STEP_NAME[step]}
          </li>
        );
      })}
    </ol>
  );
}

function Progress({ view, retry }: { view: UpdateView; retry: () => void }): JSX.Element {
  const percent: string | undefined = view.fraction === null ? undefined : `${Math.round(view.fraction * 100)}`;
  return (
    <div className="update-progress mx-auto flex w-full max-w-[640px] flex-col gap-[10px] px-[16px]">
      <div className="flex items-center gap-[10px] text-[15px] leading-[20px]">
        {view.failed && <AlertTriangle className="h-[16px] w-[16px] shrink-0 text-warning-emphasis" aria-hidden="true" />}
        <b className="min-w-0 flex-1 truncate font-semibold" data-testid="deploy-progress-head">{view.head}</b>
        {view.size !== null && <span className="update-size shrink-0 text-[13px] tabular-nums" data-testid="deploy-progress-size">{view.size}</span>}
        {view.failed && (
          <Button size="sm" data-testid="deploy-try-again" className="h-[32px] shrink-0 rounded-[8px] bg-warning-emphasis px-[14px] text-[13px] font-semibold text-background hover:bg-warning-emphasis/90 max-sm:h-[44px]" onClick={retry}>
            Try again
          </Button>
        )}
      </div>
      <div className="update-bar" role="progressbar" aria-label="Update progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent === undefined ? undefined : Number(percent)}
        data-indeterminate={view.fraction === null && !view.failed ? '' : undefined} data-testid="deploy-progress-bar">
        <div className="update-fill" style={view.fraction === null ? undefined : { width: `${(view.fraction * 100).toFixed(1)}%` }} />
      </div>
      {view.failed ? <p className="m-0 text-[13px] text-muted-foreground">{UPDATE_FAILED_LINE}</p> : (
        <div className="flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[4px]">
          <Steps steps={view.steps} />
          <span className="text-[13px] text-muted-foreground max-sm:hidden">{UPDATE_KEEP_LINE}</span>
        </div>
      )}
    </div>
  );
}

/**
 * A new version is out: stays up, with no dismiss, until the page reloads (owner-approved 2026-12-14).
 *
 * The reassurance in the copy is what makes the reload safe to take: sessions live in the agent and
 * survive it, and drafts are carried across it (draft-handoff), so nothing is lost by pressing it.
 *
 * Pressed, it does not grey out: it glides from 44 to 120 px (a 150 px top sheet on a phone) into a
 * green glass with one bar and the four steps (lib/pwa/update-progress.ts), the bar measured only
 * where real bytes are counted. A failed install turns it amber, with Try again, which goes on from
 * where it stopped. The glide follows the content's measured height (use-glide-height.ts); the
 * motion tiers are update-banner.css's.
 */
export function DeployBanner({ notice }: { notice: DeployNotice }): JSX.Element {
  const view: UpdateView = updateView(useSyncExternalStore(updateProgress.subscribe, updateProgress.get));
  const glide: GlideHeight = useGlideHeight();
  const accept = (): void => {
    // One attempt at a time: a second press joins the first, which the banner already shows.
    if (updateProgress.get().kind === 'running') return;
    tellUpdateProgress({ kind: 'pressed' });
    reloadKeepingDrafts(browserSessionStorage(), notice.accept);
  };
  return (
    <div role="status" aria-live="polite" data-testid="deploy-banner" data-reason={notice.reason}
      data-open={view.open ? '' : undefined} data-failed={view.failed ? '' : undefined}
      className="update-banner relative overflow-hidden text-[14px]" style={glide.height === null ? undefined : { height: glide.height }}>
      <div className="update-glow" aria-hidden="true" />
      <div ref={glide.inner} className="relative">
        {view.open ? (
          <div className="update-open flex h-[120px] items-center max-sm:h-[150px]"><Progress view={view} retry={accept} /></div>
        ) : (
          <div className="flex min-h-[44px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-4 py-[6px]">
            <RefreshCw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-semibold">{TITLE[notice.reason]}</strong>. Reload to continue. You stay signed in<span className="max-sm:hidden"> and unsent messages are kept</span>.
            </span>
            <Button size="sm" variant="secondary" data-testid="deploy-reload" className="max-sm:min-h-[44px]" onClick={accept}>Reload</Button>
          </div>
        )}
      </div>
    </div>
  );
}
