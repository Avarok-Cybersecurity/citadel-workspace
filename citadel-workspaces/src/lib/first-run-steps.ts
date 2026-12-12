/**
 * What else the first minute after signing in puts on screen, so one thing is asked at a time:
 * the terms gate (components/terms/use-terms-gate.ts) and the phone's "keep my data" step
 * (components/mobile-onboarding/MobilePostSignInSteps.tsx) each say where they stand, and the
 * notifications question (lib/notification-ask) waits for both.
 */
import { createValueStore, type ValueStore } from './value-store';

/** `checking` until the step knows whether it has anything to show. */
export type FirstRunStep = 'checking' | 'showing' | 'clear';

export const termsStep: ValueStore<FirstRunStep> = createValueStore<FirstRunStep>('first-run-terms', 'checking');
export const phoneStep: ValueStore<FirstRunStep> = createValueStore<FirstRunStep>('first-run-phone', 'checking');
