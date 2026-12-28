import { useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { ScreenCard } from '@/components/first-screen/ScreenCard';
import { HomeLink } from '@/components/first-screen/ScreenHeader';
import { SignedOutPage } from '@/components/first-screen/SignedOutPage';
import { LegalLinks } from '@/components/terms/LegalLinks';
import { StepIndicator } from '@/components/ui/step-indicator';
import { oneTimeSecretOnScreen, subscribeOneTimeSecret } from '@/lib/onboarding/one-time-secret-on-screen';

export interface CreateWorkspaceLayoutProps {
  /** 1-based position among the form steps, or `undefined` on an outcome screen. */
  readonly stepNumber: number | undefined;
  readonly stepLabels: readonly string[];
  readonly children: ReactNode;
}

/**
 * The branded frame every create-workspace screen sits in.
 *
 * The first screen's own ground, header and card (SignedOutPage), so arriving here
 * reads as the next page of the same site rather than a form bolted on.
 */
export function CreateWorkspaceLayout({ stepNumber, stepLabels, children }: CreateWorkspaceLayoutProps): JSX.Element {
  // While a one-time secret is on screen the header offers no way off the page: either link lost it.
  const holdingSecret: boolean = useSyncExternalStore(subscribeOneTimeSecret, oneTimeSecretOnScreen);
  return (
    <SignedOutPage logoIsLink={!holdingSecret} aside={holdingSecret ? null : <HomeLink>Back to sign in</HomeLink>}>
      <main className="mx-auto w-full max-w-3xl pb-6 pt-8">
        {stepNumber !== undefined && (
          <div className="mb-6">
            <StepIndicator currentStep={stepNumber} totalSteps={stepLabels.length} labels={[...stepLabels]} />
          </div>
        )}
        <ScreenCard label="Create a workspace" width="md:w-full" testId="create-workspace" state={undefined} height={null} innerRef={undefined}>
          {children}
        </ScreenCard>
        <p className="mt-6 text-center text-xs text-muted-foreground">
          Direct messages, calls, files and live documents are end-to-end encrypted with post-quantum cryptography; a space's chat is encrypted in transit to the workspace's server.
        </p>
        <LegalLinks className="mt-3 flex justify-center" />
      </main>
    </SignedOutPage>
  );
}
