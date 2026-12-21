/**
 * Whether what comes later in the first minute after signing in may ask now: the workspace is
 * open, the terms are answered and, on a phone, its keep-my-data step is done
 * (lib/first-run-steps.ts). The new-features modal waits for this; the notifications question
 * waits for this and for that modal.
 */
import { useState, useSyncExternalStore } from 'react';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { earlierStepsClear, phoneStep, termsStep, type FirstRunStep } from '@/lib/first-run-steps';
import { detectDeviceProfile, readDeviceSignals } from '@/lib/mobile-onboarding/device-profile';
import type { ValueStore } from '@/lib/value-store';

const useStep = (store: ValueStore<FirstRunStep>): FirstRunStep => useSyncExternalStore(store.subscribe, store.get, store.get);

export function useFirstRunReady(): boolean {
  const { state } = useWorkspace();
  const terms: FirstRunStep = useStep(termsStep);
  const phone: FirstRunStep = useStep(phoneStep);
  const [onPhone] = useState<boolean>((): boolean => detectDeviceProfile(readDeviceSignals(navigator)).kind === 'mobile');
  return state.workspace !== undefined && state.workspace !== null && state.currentUser !== undefined
    && earlierStepsClear(terms, phone, onPhone);
}
