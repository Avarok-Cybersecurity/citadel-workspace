import { Button } from '@/components/ui/button';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { OnboardingEvent, OnboardingStep } from '@/lib/mobile-onboarding/onboarding-machine';
import { OnboardingScreen, TAP } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone.installed = AGENT_SETUP_COPY.phone.installed;

/**
 * Android after installing from this tab. Chrome gives a page no way to open the installed app,
 * so this says where it is; the app shares this tab's storage, so the invite goes with it.
 */
export function OpenInstalledAppStep({ step, dispatch }: { step: Extract<OnboardingStep, { step: 'open-installed-app' }>; dispatch: (e: OnboardingEvent) => void }): JSX.Element {
  return (
    <OnboardingScreen step="open-installed-app" heading={COPY.heading}>
      <div className="flex items-center gap-3">
        <span className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-md bg-muted" aria-hidden="true">
          <CitadelLogo variant="mark" height={24} />
        </span>
        <p className="text-sm text-muted-foreground" data-testid="open-installed-app-body" data-invite={step.invite === null ? 'none' : 'carried'}>{COPY.body}</p>
      </div>
      <Button variant="ghost" className={`${TAP} self-start px-0 text-muted-foreground`} data-testid="installed-continue-in-browser" onClick={() => dispatch({ type: 'install-deferred' })}>
        {COPY.continueInBrowser}
      </Button>
    </OnboardingScreen>
  );
}
