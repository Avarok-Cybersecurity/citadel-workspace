import { useEffect, useState } from 'react';
import { HardDrive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { toastError } from '@/lib/toast-helpers';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { mobileSeam, type PersistentStorageOutcome, type RequestPersistentStorage } from '@/lib/mobile-onboarding/lane-seams';
import type { LaneStepState } from '@/lib/mobile-onboarding/onboarding-machine';
import { phoneStep, type FirstRunStep } from '@/lib/first-run-steps';
import { useMobileOnboarding, type MobileOnboarding } from './use-mobile-onboarding';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { TAP } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone.storage = AGENT_SETUP_COPY.phone.storage;

/**
 * After signing in on a phone: keep the data. A card over the workspace rather than a dialog, so
 * the conversation the person came for is already there behind it. It asks the lane that
 * implements it (lane-seams.ts); a step whose lane has not shipped is never shown
 * (onboarding-machine.ts). The notifications question waits for it (lib/first-run-steps.ts).
 */
export default function MobilePostSignInSteps({ store }: { store: OnboardingStoreIO }): JSX.Element | null {
  const { step, dispatch }: MobileOnboarding = useMobileOnboarding(true, store, null);
  const { toast } = useToast();
  const [busy, setBusy] = useState<boolean>(false);
  const standing: FirstRunStep = step === null ? 'checking' : step.step === 'persist-storage' ? 'showing' : 'clear';
  useEffect((): void => phoneStep.set(standing), [standing]);
  if (standing !== 'showing') return null;

  const answered = (outcome: LaneStepState<PersistentStorageOutcome>): void => dispatch({ type: 'persistence-answered', outcome });
  const allow = (): void => {
    const lane: RequestPersistentStorage | null = mobileSeam('requestPersistentStorage');
    if (lane === null) throw new Error('the persist-storage step showed without its lane');
    setBusy(true);
    lane().then(answered, (error: unknown) => toastError(toast, COPY.heading, error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  };

  return (
    <section
      className="fixed inset-x-3 bottom-3 z-40 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg sm:left-auto sm:w-96"
      aria-labelledby="mobile-post-sign-in-heading"
      data-testid="mobile-onboarding"
      data-step="persist-storage"
    >
      <h2 id="mobile-post-sign-in-heading" className="flex items-center gap-2 font-medium">
        <HardDrive className="h-5 w-5" aria-hidden="true" />
        {COPY.heading}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{COPY.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className={TAP} disabled={busy} onClick={allow}>{COPY.allow}</Button>
        <Button variant="ghost" className={TAP} disabled={busy} onClick={() => answered('skipped')}>{COPY.later}</Button>
      </div>
    </section>
  );
}
