/**
 * A new workspace's setup list on Home (setup-steps.ts): what is done, what is left, and one press
 * to do each remaining step. A finished step is a line, not a control. It is drawn only while a
 * step this person can do is still open, in a workspace that is still new, and it can be hidden
 * for good.
 */
import { CheckCircle2, ChevronRight, Circle } from 'lucide-react';
import { setupProgress, type SetupStep, type SetupStepId } from '@/lib/home/setup-steps';

interface SetupListProps {
  readonly workspaceName: string;
  readonly steps: readonly SetupStep[];
  readonly onStep: (id: SetupStepId) => void;
  /** The person does not want the list again. */
  readonly onHide: () => void;
}

const ROW: string = 'flex min-h-[56px] w-full min-w-0 items-center gap-[12px] rounded-lg px-[10px] py-[8px] text-left';

function Words({ step }: { step: SetupStep }): JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={step.done ? 'text-sm text-muted-foreground' : 'text-sm font-semibold text-foreground'}>{step.title}</span>
      <span className="text-[13px] text-muted-foreground">{step.detail}</span>
    </span>
  );
}

export function SetupList({ workspaceName, steps, onStep, onHide }: SetupListProps): JSX.Element | null {
  if (steps.length === 0) return null;
  const { done, of } = setupProgress(steps);
  const next: SetupStepId | undefined = steps.find((step: SetupStep): boolean => !step.done)?.id;
  return (
    <section aria-labelledby="home-setup-heading" data-testid="home-setup" className="flex min-w-0 flex-col gap-[4px] rounded-xl border border-border bg-card p-[12px]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-[12px] gap-y-[6px] px-[10px] pb-[4px]">
        <h2 id="home-setup-heading" className="text-base font-semibold text-foreground max-md:basis-full">Set up {workspaceName}</h2>
        <span role="img" aria-label={`${done} of ${of} done`} className="h-[6px] min-w-[80px] flex-1 overflow-hidden rounded-full bg-foreground/10" data-testid="home-setup-meter">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${(done / of) * 100}%` }} />
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground" aria-hidden="true">{done} of {of}</span>
        <div className="flex min-w-0 basis-full flex-wrap items-center justify-between gap-x-[12px]">
          <p className="min-w-0 text-[13px] text-muted-foreground">You can leave and come back. This list goes once the workspace is in use.</p>
          <button type="button" onClick={onHide} data-testid="home-setup-hide"
            className="-mx-[8px] inline-flex min-h-[32px] shrink-0 coarse:min-h-[44px] items-center rounded-md px-[8px] text-[13px] font-medium text-primary-accent transition-colors duration-150 hover:bg-primary-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Hide this list
          </button>
        </div>
      </div>
      <ul className="flex min-w-0 flex-col">
        {steps.map((step: SetupStep) => (
          <li key={step.id} className="min-w-0">
            {step.done ? (
              <div className={ROW} data-testid={`setup-step-${step.id}`} data-done="true">
                <CheckCircle2 className="h-[18px] w-[18px] shrink-0 text-success-emphasis" aria-hidden="true" />
                <Words step={step} />
                <span className="sr-only">Done</span>
              </div>
            ) : (
              <button type="button" onClick={(): void => onStep(step.id)} data-testid={`setup-step-${step.id}`} data-done="false"
                className={`${ROW} transition-colors duration-150 hover:bg-primary-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}>
                <Circle className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
                <Words step={step} />
                {step.id === next
                  ? <span className="inline-flex h-[36px] shrink-0 items-center rounded-md bg-primary px-[12px] text-sm font-medium text-primary-foreground max-md:sr-only">{step.action}</span>
                  : null}
                <ChevronRight className={`h-[16px] w-[16px] shrink-0 text-muted-foreground ${step.id === next ? 'md:hidden' : ''}`} aria-hidden="true" />
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
