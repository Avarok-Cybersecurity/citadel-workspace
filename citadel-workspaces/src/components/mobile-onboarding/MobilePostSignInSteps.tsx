import { useState } from 'react';
import { Bell, HardDrive } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { toastError } from '@/lib/toast-helpers';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { mobileSeam } from '@/lib/mobile-onboarding/lane-seams';
import type { OnboardingEvent } from '@/lib/mobile-onboarding/onboarding-machine';
import { useMobileOnboarding, type MobileOnboarding } from './use-mobile-onboarding';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import { TAP } from './onboarding-ui';

const COPY: typeof AGENT_SETUP_COPY.phone = AGENT_SETUP_COPY.phone;

/**
 * After signing in on a phone: keep the data, then notifications. A card over the workspace
 * rather than a dialog, so the conversation the person came for is already there behind it.
 * Each asks the lane that implements it (lane-seams.ts); a step whose lane has not shipped is
 * never shown (onboarding-machine.ts).
 */
export default function MobilePostSignInSteps({ store }: { store: OnboardingStoreIO }): JSX.Element | null {
  const { step, dispatch }: MobileOnboarding = useMobileOnboarding(true, store, null);
  const { toast } = useToast();
  const [busy, setBusy] = useState<boolean>(false);
  if (step === null || (step.step !== 'persist-storage' && step.step !== 'notifications')) return null;

  const storage: boolean = step.step === 'persist-storage';
  const words: typeof COPY.storage | typeof COPY.notifications = storage ? COPY.storage : COPY.notifications;

  function ask<O extends string>(lane: (() => Promise<O>) | null, done: (outcome: O) => void): void {
    if (lane === null) throw new Error(`the ${String(step?.step)} step showed without its lane`);
    setBusy(true);
    lane().then(done, (error: unknown) => toastError(toast, words.heading, error instanceof Error ? error.message : String(error)))
      .finally(() => setBusy(false));
  }
  const allow = (): void => storage
    ? ask(mobileSeam('requestPersistentStorage'), (outcome) => dispatch({ type: 'persistence-answered', outcome }))
    : ask(mobileSeam('subscribeToPush'), (outcome) => dispatch({ type: 'notifications-answered', outcome }));
  const later: OnboardingEvent = storage
    ? { type: 'persistence-answered', outcome: 'skipped' }
    : { type: 'notifications-answered', outcome: 'skipped' };

  return (
    <section
      className="fixed inset-x-3 bottom-3 z-40 rounded-xl border border-border bg-card p-4 text-card-foreground shadow-lg sm:left-auto sm:w-96"
      aria-labelledby="mobile-post-sign-in-heading"
      data-testid="mobile-onboarding"
      data-step={step.step}
    >
      <h2 id="mobile-post-sign-in-heading" className="flex items-center gap-2 font-medium">
        {storage ? <HardDrive className="h-5 w-5" aria-hidden="true" /> : <Bell className="h-5 w-5" aria-hidden="true" />}
        {words.heading}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{words.body}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button className={TAP} disabled={busy} onClick={allow}>{words.allow}</Button>
        <Button variant="ghost" className={TAP} disabled={busy} onClick={() => dispatch(later)}>{words.later}</Button>
      </div>
    </section>
  );
}
