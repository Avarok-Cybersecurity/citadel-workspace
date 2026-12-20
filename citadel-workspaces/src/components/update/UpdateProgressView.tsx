import { AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { UPDATE_STEPS, type StepMark, type UpdateStep, type UpdateView } from '@/lib/pwa/update-progress';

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

const ACTION: string = 'h-[32px] shrink-0 rounded-[8px] px-[14px] text-[13px] font-semibold max-sm:h-[44px]';

/**
 * The pressed banner's inside: one headline, one bar, and the page's four steps while the page has
 * a part in the update. A failure says why where the agent gave a reason, offers Try again, and
 * (for the agent's, which pressing again may not cure) a way to put it away.
 */
export function UpdateProgressView({ view, retry, close }: { view: UpdateView; retry: () => void; close: () => void }): JSX.Element {
  const percent: string | undefined = view.fraction === null ? undefined : `${Math.round(view.fraction * 100)}`;
  return (
    <div className="update-progress mx-auto flex w-full max-w-[640px] flex-col gap-[10px] px-[16px]">
      <div className="flex items-center gap-[10px] text-[15px] leading-[20px]">
        {view.failed && <AlertTriangle className="h-[16px] w-[16px] shrink-0 text-warning-emphasis" aria-hidden="true" />}
        {view.done && <Check className="h-[16px] w-[16px] shrink-0 text-success-emphasis" aria-hidden="true" />}
        {/* A failure's headline wraps: beside Try again and Close on a phone, one line cut it short. */}
        <b className={`min-w-0 flex-1 font-semibold ${view.failed ? '' : 'truncate'}`} data-testid="deploy-progress-head">{view.head}</b>
        {view.size !== null && <span className="update-size shrink-0 text-[13px] tabular-nums" data-testid="deploy-progress-size">{view.size}</span>}
        {view.failed && (
          <Button size="sm" data-testid="deploy-try-again" className={`${ACTION} bg-warning-emphasis text-background hover:bg-warning-emphasis/90`} onClick={retry}>
            Try again
          </Button>
        )}
        {view.failed && view.why !== null && (
          <Button size="sm" variant="ghost" data-testid="deploy-close" className={ACTION} onClick={close}>Close</Button>
        )}
      </div>
      <div className="update-bar" role="progressbar" aria-label="Update progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent === undefined ? undefined : Number(percent)}
        data-indeterminate={view.fraction === null && !view.failed ? '' : undefined} data-testid="deploy-progress-bar">
        <div className="update-fill" style={view.fraction === null ? undefined : { width: `${(view.fraction * 100).toFixed(1)}%` }} />
      </div>
      {view.failed ? <p className="m-0 text-[13px] text-muted-foreground" data-testid="deploy-failed-why">{view.why ?? UPDATE_FAILED_LINE}</p> : (
        <div className="flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[4px]">
          {view.showSteps ? <Steps steps={view.steps} /> : <span className="text-[13px] text-muted-foreground">The agent restarts. This takes about a minute.</span>}
          <span className="text-[13px] text-muted-foreground max-sm:hidden">{UPDATE_KEEP_LINE}</span>
        </div>
      )}
    </div>
  );
}
