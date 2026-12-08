import { Copy, EllipsisVertical, Share, SquarePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { InstallAppButton } from '@/components/pwa/InstallAppButton';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { handoffText } from '@/lib/mobile-onboarding/invite-handoff';
import type { OnboardingEvent, OnboardingStep } from '@/lib/mobile-onboarding/onboarding-machine';
import { IllustratedSteps, OnboardingScreen, TAP, useCopyText } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone.install = AGENT_SETUP_COPY.phone.install;
const appGlyph: JSX.Element = <CitadelLogo variant="mark" height={24} />;

/**
 * Add to Home Screen. iOS has no install prompt a page can raise, so it gets the Share-sheet
 * steps with the glyphs Safari shows; Chromium replays its captured prompt through the app's
 * one install button; any other Android browser gets its menu steps.
 */
export function InstallStep({ step, dispatch }: { step: Extract<OnboardingStep, { step: 'install' }>; dispatch: (e: OnboardingEvent) => void }): JSX.Element {
  const copy: (text: string) => void = useCopyText();
  return (
    <OnboardingScreen step="install" heading={COPY.heading}>
      <p className="text-sm text-muted-foreground" data-testid="install-why" data-method={step.method}>{AGENT_SETUP_COPY.phone.why}</p>

      {step.method === 'ios-share-sheet' && (
        <IllustratedSteps
          label={COPY.heading}
          steps={[
            { text: COPY.iosSteps[0], glyph: <Share className="h-5 w-5" /> },
            { text: COPY.iosSteps[1], glyph: <SquarePlus className="h-5 w-5" /> },
            { text: COPY.iosSteps[2], glyph: appGlyph },
          ]}
        />
      )}
      {step.method === 'browser-prompt' && (
        <InstallAppButton className={`${TAP} inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-medium text-primary-foreground hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring`} />
      )}
      {step.method === 'browser-menu' && (
        <IllustratedSteps
          label={COPY.heading}
          steps={[
            { text: COPY.menuSteps[0], glyph: <EllipsisVertical className="h-5 w-5" /> },
            { text: COPY.menuSteps[1], glyph: <SquarePlus className="h-5 w-5" /> },
            { text: COPY.menuSteps[2], glyph: appGlyph },
          ]}
        />
      )}

      {step.invite !== null && step.os === 'ios' && (
        <section className="rounded-lg border border-border p-3" aria-labelledby="install-invite-heading" data-testid="install-invite">
          <h2 id="install-invite-heading" className="text-sm font-medium">{COPY.inviteHeading}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{COPY.inviteBody}</p>
          <code className="mt-2 block break-all rounded bg-muted px-3 py-2 text-sm">{step.invite.server}</code>
          <Button variant="outline" className={`mt-2 ${TAP}`} onClick={() => step.invite && copy(handoffText(window.location.origin, step.invite))}>
            <Copy aria-hidden="true" />{COPY.copyInvite}
          </Button>
        </section>
      )}

      <Button variant="ghost" className={`${TAP} self-start px-0 text-muted-foreground`} data-testid="install-continue-in-browser" onClick={() => dispatch({ type: 'install-deferred' })}>
        {COPY.continueInBrowser}
      </Button>
    </OnboardingScreen>
  );
}
