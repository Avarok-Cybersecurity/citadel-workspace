/**
 * The consent pop-up's screens as a pure state machine: sign in → allow → done, or a refusal.
 * consent-flow.ts feeds it what the backend answers; the React screens only render it.
 */
import { isAdmissionRefusal, type AdmissionRefusal } from '@/lib/admission/refusal';
import { offersDeviceSignIn } from '@/lib/sign-in/offers-device';
import type { ConsentView, ExternalGrant } from './wire-types';
import type { ConsentOutcome } from './popup-messages';

/** Why a sign-in failed; an admission refusal is answered on the human check, not as an error. */
export interface SignInFailure {
  readonly message: string;
  readonly admission: AdmissionRefusal | null;
  /** This window's agent holds no such account (it never does before a pairing): another device can sign it in. */
  readonly offerDevice: boolean;
}

export function signInFailureOf(error: unknown): SignInFailure {
  return {
    message: error instanceof Error ? error.message : String(error),
    admission: isAdmissionRefusal(error) ? error : null,
    offerDevice: offersDeviceSignIn(error),
  };
}

export type ConsentScreen =
  /** web_message: waiting for the app's ack. Nothing is asked of the person before it. */
  | { readonly step: 'proving' }
  | { readonly step: 'sign-in'; readonly busy: boolean; readonly error: SignInFailure | null }
  | { readonly step: 'consent'; readonly view: ConsentView; readonly chosen: ReadonlySet<ExternalGrant>; readonly busy: boolean }
  | { readonly step: 'done'; readonly outcome: ConsentOutcome; readonly appName: string }
  | { readonly step: 'refused'; readonly reason: string; readonly detail: string };

export type ConsentEvent =
  | { readonly kind: 'proved' }
  | { readonly kind: 'submitted' }
  | { readonly kind: 'sign-in-failed'; readonly failure: SignInFailure }
  | { readonly kind: 'described'; readonly view: ConsentView }
  | { readonly kind: 'toggled'; readonly grant: ExternalGrant }
  | { readonly kind: 'deciding' }
  | { readonly kind: 'finished'; readonly outcome: ConsentOutcome }
  | { readonly kind: 'refused'; readonly reason: string; readonly detail: string };

export function initialScreen(proving: boolean): ConsentScreen {
  return proving ? { step: 'proving' } : { step: 'sign-in', busy: false, error: null };
}

/** The grants the person may switch: only those the kernel offers as available. */
export function switchable(view: ConsentView): ReadonlySet<ExternalGrant> {
  return new Set(view.grants.filter((offer) => offer.state === 'Available').map((offer) => offer.grant));
}

/** What Allow sends: the switched-on grants that are available, in the view's order. */
export function grantsToAuthorize(screen: ConsentScreen): ExternalGrant[] {
  if (screen.step !== 'consent') return [];
  const offered: ReadonlySet<ExternalGrant> = switchable(screen.view);
  return screen.view.grants.map((offer) => offer.grant).filter((grant) => offered.has(grant) && screen.chosen.has(grant));
}

function unexpected(screen: ConsentScreen, event: ConsentEvent): never {
  throw new Error(`consent pop-up: '${event.kind}' cannot happen on the '${screen.step}' screen`);
}

export function nextScreen(screen: ConsentScreen, event: ConsentEvent): ConsentScreen {
  if (event.kind === 'refused') return { step: 'refused', reason: event.reason, detail: event.detail };
  switch (event.kind) {
    case 'proved':
      return screen.step === 'proving' ? { step: 'sign-in', busy: false, error: null } : unexpected(screen, event);
    case 'submitted':
      return screen.step === 'sign-in' && !screen.busy ? { step: 'sign-in', busy: true, error: null } : unexpected(screen, event);
    case 'sign-in-failed':
      return screen.step === 'sign-in' ? { step: 'sign-in', busy: false, error: event.failure } : unexpected(screen, event);
    case 'described':
      return screen.step === 'sign-in' && screen.busy
        ? { step: 'consent', view: event.view, chosen: switchable(event.view), busy: false }
        : unexpected(screen, event);
    case 'toggled': {
      if (screen.step !== 'consent') return unexpected(screen, event);
      if (screen.busy || !switchable(screen.view).has(event.grant)) return screen;
      const chosen: Set<ExternalGrant> = new Set(screen.chosen);
      if (chosen.has(event.grant)) chosen.delete(event.grant);
      else chosen.add(event.grant);
      return { ...screen, chosen };
    }
    case 'deciding':
      return screen.step === 'consent' && !screen.busy ? { ...screen, busy: true } : unexpected(screen, event);
    case 'finished':
      return screen.step === 'consent' && screen.busy
        ? { step: 'done', outcome: event.outcome, appName: screen.view.app_name }
        : unexpected(screen, event);
  }
}
