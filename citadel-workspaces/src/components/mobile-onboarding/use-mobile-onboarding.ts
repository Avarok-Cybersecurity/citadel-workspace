import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { detectStandalone, getPromptEvent, isAppInstalled, subscribeToInstallState } from '@/components/pwa/install-prompt-store';
import { warnLog } from '@/lib/debug-config';
import { detectDeviceProfile, readDeviceSignals, type DeviceProfile } from '@/lib/mobile-onboarding/device-profile';
import type { PendingInvite } from '@/lib/mobile-onboarding/invite-handoff';
import { mobileSeam } from '@/lib/mobile-onboarding/lane-seams';
import {
  applyOnboardingEvent,
  onboardingStep,
  type OnboardingEvent,
  type OnboardingRecord,
  type OnboardingStep,
} from '@/lib/mobile-onboarding/onboarding-machine';
import { loadOnboardingRecord, saveOnboardingRecord, type OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';

export interface MobileOnboarding {
  /** `null` until the record has been read. */
  step: OnboardingStep | null;
  dispatch: (event: OnboardingEvent) => void;
}

/**
 * `pageInvite` is the invite on the URL the page OPENED at, read before anything ran: the
 * landing page's join wizard consumes and clears those parameters on its own schedule.
 *
 * The onboarding step for this page, from the browser's facts and the stored record, and the
 * one way to move it on. Every event is saved as it happens, so a decision survives the app
 * being closed in the middle of onboarding.
 */
export function useMobileOnboarding(signedIn: boolean, io: OnboardingStoreIO, pageInvite: PendingInvite | null): MobileOnboarding {
  // Re-read on every install-state change: launching the installed app flips display-mode.
  useSyncExternalStore(subscribeToInstallState, isAppInstalled, () => false);
  const promptOffered: boolean = useSyncExternalStore(subscribeToInstallState, () => getPromptEvent() !== null, () => false);
  // `appinstalled` fired while this page is still a browser tab: the app is on the home screen now.
  const installedFromHere: boolean = useSyncExternalStore(subscribeToInstallState, () => isAppInstalled() && !detectStandalone(), () => false);
  const profile: DeviceProfile = detectDeviceProfile(readDeviceSignals(navigator));

  const [record, setRecord] = useState<OnboardingRecord | null>(null);
  const latest: React.MutableRefObject<OnboardingRecord | null> = useRef<OnboardingRecord | null>(null);

  const commit: (next: OnboardingRecord) => void = useCallback((next: OnboardingRecord): void => {
    latest.current = next;
    setRecord(next);
    saveOnboardingRecord(io, next).catch((error: unknown) => warnLog('MobileOnboarding', 'could not save the onboarding record', error));
  }, [io]);

  useEffect(() => {
    let cancelled: boolean = false;
    void loadOnboardingRecord(io, (problem: string) => warnLog('MobileOnboarding', problem)).then((loaded: OnboardingRecord) => {
      if (cancelled) return;
      // The link this page opened from is the newest word on the invite.
      if (pageInvite !== null && pageInvite.server !== loaded.invite?.server) commit(applyOnboardingEvent(loaded, { type: 'invite-seen', invite: pageInvite }));
      else { latest.current = loaded; setRecord(loaded); }
    }, (error: unknown) => {
      warnLog('MobileOnboarding', 'could not read the onboarding record', error);
    });
    return (): void => { cancelled = true; };
  }, [io, commit, pageInvite]);

  const dispatch: (event: OnboardingEvent) => void = useCallback((event: OnboardingEvent): void => {
    const current: OnboardingRecord | null = latest.current;
    if (current === null) throw new Error('an onboarding event arrived before the record was read');
    commit(applyOnboardingEvent(current, event));
  }, [commit]);

  const step: OnboardingStep | null = record === null ? null : onboardingStep({
    profile,
    inPageAgent: mobileSeam('inPageAgent') === null ? 'not-provisioned' : 'provisioned',
    installPrompt: installedFromHere ? 'accepted' : promptOffered ? 'available' : 'not-offered',
    signedIn,
    lanes: {
      persistence: mobileSeam('requestPersistentStorage') === null ? 'not-provided' : 'provided',
      push: mobileSeam('subscribeToPush') === null ? 'not-provided' : 'provided',
    },
    record,
  });
  return { step, dispatch };
}
