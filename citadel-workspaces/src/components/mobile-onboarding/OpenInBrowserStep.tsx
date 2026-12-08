import { Copy, ExternalLink, EllipsisVertical, Compass } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { chromeIntentUrl } from '@/lib/mobile-onboarding/open-in-browser';
import type { OnboardingStep } from '@/lib/mobile-onboarding/onboarding-machine';
import { IllustratedSteps, OnboardingScreen, TAP, useCopyText } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone.inApp = AGENT_SETUP_COPY.phone.inApp;

/** Inside Instagram, Facebook, LinkedIn, Gmail and the like: leave for the phone's own browser. */
export function OpenInBrowserStep({ step }: { step: Extract<OnboardingStep, { step: 'open-in-browser' }> }): JSX.Element {
  const copy: (text: string) => void = useCopyText();
  const here: string = window.location.href;
  return (
    <OnboardingScreen step="open-in-browser" heading={step.os === 'ios' ? COPY.iosHeading : COPY.androidHeading}>
      <p className="text-sm text-muted-foreground" data-testid="open-in-browser-app" data-app={step.app}>{COPY.body}</p>
      {step.os === 'ios' ? (
        <IllustratedSteps
          label={COPY.iosHeading}
          steps={[
            { text: COPY.iosSteps[0], glyph: <EllipsisVertical className="h-5 w-5" /> },
            { text: COPY.iosSteps[1], glyph: <Compass className="h-5 w-5" /> },
          ]}
        />
      ) : (
        <Button asChild className={TAP}>
          <a href={chromeIntentUrl(here)} data-testid="open-in-chrome">
            <ExternalLink aria-hidden="true" />{COPY.androidButton}
          </a>
        </Button>
      )}
      <p className="text-sm text-muted-foreground">{COPY.copyLinkHint}</p>
      <Button variant="outline" className={`${TAP} self-start`} onClick={() => copy(here)}>
        <Copy aria-hidden="true" />{COPY.copyLink}
      </Button>
    </OnboardingScreen>
  );
}
