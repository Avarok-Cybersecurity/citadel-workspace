import { useCallback } from 'react';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { useToast } from '@/hooks/use-toast';
import { toastError, toastSuccess } from '@/lib/toast-helpers';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';

/** A thumb-sized target, in px: the root font is 14px, so rem sizes come out smaller than they read. */
export const TAP: string = 'min-h-[44px] min-w-[44px]';

const COPY: typeof AGENT_SETUP_COPY.phone = AGENT_SETUP_COPY.phone;

/** One onboarding screen: the landmark, the brand, the heading, then the step. */
export function OnboardingScreen({ step, heading, children }: { step: string; heading: string; children: React.ReactNode }): JSX.Element {
  return (
    <main
      className="min-h-dvh bg-background px-6 py-10 text-foreground"
      data-testid="mobile-onboarding"
      data-step={step}
      aria-labelledby="mobile-onboarding-heading"
    >
      <div className="mx-auto flex w-full max-w-md flex-col gap-5">
        <CitadelLogo variant="horizontal" height={32} />
        <h1 id="mobile-onboarding-heading" className="text-2xl font-semibold leading-tight">{heading}</h1>
        {children}
      </div>
    </main>
  );
}

/** Numbered steps, each with the glyph the person will see on their screen. */
export function IllustratedSteps({ steps, label }: { steps: ReadonlyArray<{ text: string; glyph: React.ReactNode }>; label: string }): JSX.Element {
  return (
    <ol className="flex flex-col gap-3" aria-label={label}>
      {steps.map(({ text, glyph }, i: number) => (
        <li key={text} className="flex items-center gap-3 rounded-lg border border-border bg-card p-3">
          <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md bg-muted text-foreground" aria-hidden="true">
            {glyph}
          </span>
          <span className="text-sm"><span className="sr-only">Step {i + 1}: </span>{text}</span>
        </li>
      ))}
    </ol>
  );
}

/** Copy text, and say whether it worked. */
export function useCopyText(): (text: string) => void {
  const { toast } = useToast();
  return useCallback((text: string): void => {
    navigator.clipboard.writeText(text).then(
      () => toastSuccess(toast, COPY.copied),
      () => toastError(toast, COPY.copyRefused),
    );
  }, [toast]);
}
