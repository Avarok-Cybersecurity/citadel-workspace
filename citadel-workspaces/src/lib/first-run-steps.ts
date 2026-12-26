/**
 * What else the first minute after signing in puts on screen, so one thing is asked at a time:
 * the terms gate (components/terms/use-terms-gate.ts) and the phone's "keep my data" step
 * (components/mobile-onboarding/MobilePostSignInSteps.tsx) each say where they stand; the
 * new-features modal (components/new-features) waits for both, and the notifications question
 * (lib/notification-ask) waits for all three.
 */
import { createValueStore, type ValueStore } from './value-store';

/** `checking` until the step knows whether it has anything to show. */
export type FirstRunStep = 'checking' | 'showing' | 'clear';

export const termsStep: ValueStore<FirstRunStep> = createValueStore<FirstRunStep>('first-run-terms', 'checking');
export const phoneStep: ValueStore<FirstRunStep> = createValueStore<FirstRunStep>('first-run-phone', 'checking');
export const featuresStep: ValueStore<FirstRunStep> = createValueStore<FirstRunStep>('first-run-features', 'checking');

/** The terms are answered and, on a phone, its keep-my-data step is done. */
export function earlierStepsClear(terms: FirstRunStep, phone: FirstRunStep, onPhone: boolean): boolean {
  return terms === 'clear' && (!onPhone || phone === 'clear');
}
