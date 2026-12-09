import { lazy, Suspense, useState, type LazyExoticComponent } from 'react';
import { RouteFallback } from '@/components/RouteFallback';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import { inviteFromPageUrl, type PendingInvite } from '@/lib/mobile-onboarding/invite-handoff';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';
import type { MobileOnboardingHostProps } from './MobileOnboardingHost';
import { BROWSER_ONBOARDING_STORE } from './browser-onboarding-store';

const Host: LazyExoticComponent<(props: MobileOnboardingHostProps) => JSX.Element> = lazy(() => import('./MobileOnboardingHost'));
const PostSignIn: LazyExoticComponent<(props: { store: OnboardingStoreIO }) => JSX.Element | null> = lazy(() => import('./MobilePostSignInSteps'));

/**
 * The landing page, behind phone onboarding when this is a phone. A computer renders the page
 * exactly as before and never loads the onboarding code; anything else (a phone, or a device
 * detection cannot place, which onboarding names as such) loads it.
 */
export function MobileOnboardingGate({ children }: { children: React.ReactNode }): JSX.Element {
  // Read at the first render, before the landing page's effects consume the join parameters.
  const [pageInvite] = useState<PendingInvite | null>(() => inviteFromPageUrl(window.location.href));
  if (detectDeviceProfile(readDeviceSignals(navigator)).kind === 'desktop') return <>{children}</>;
  return (
    <Suspense fallback={<RouteFallback />}>
      <Host pageInvite={pageInvite} store={BROWSER_ONBOARDING_STORE}>{children}</Host>
    </Suspense>
  );
}

/** The signed-in steps (storage, notifications), on phones only. */
export function MobilePostSignInGate(): JSX.Element | null {
  if (detectDeviceProfile(readDeviceSignals(navigator)).kind !== 'mobile') return null;
  return (
    <Suspense fallback={null}>
      <PostSignIn store={BROWSER_ONBOARDING_STORE} />
    </Suspense>
  );
}
