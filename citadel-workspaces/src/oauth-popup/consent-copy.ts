/** The consent pop-up's words: one entry per grant, offer state and reason. Pure. */
import { LOCAL_REASONS } from './consent-flow';
import type { ExternalGrant, GrantOfferState } from './wire-types';

export interface GrantCopy {
  readonly label: string;
  readonly detail: string;
}

/** Every grant (contract formats §1). A grant added to the protocol fails typecheck here until it has words. */
export const GRANT_COPY: Readonly<Record<ExternalGrant, GrantCopy>> = {
  profile: { label: 'Your name and username', detail: 'So the app knows who you are' },
  'profile.picture': { label: 'Your profile picture', detail: 'Shown next to your name' },
  workspace: { label: 'This workspace and your role', detail: 'Its name and address, and your role in it' },
  renew: { label: 'Stay signed in', detail: 'Renews access for up to 30 days of use' },
  identity: { label: 'Your Citadel identity', detail: 'Its fingerprint, the same in every app you allow' },
  'members.read': { label: 'See who is in the workspace', detail: 'Names only, as you see them; read only' },
  'tree.read': { label: 'See the spaces you can open', detail: 'Names only; nothing is changed' },
};

/** Why a requested grant cannot be switched on. */
export const UNAVAILABLE_COPY: Readonly<Record<Exclude<GrantOfferState, 'Available'>, string>> = {
  NotHeld: 'Your role in this workspace does not include this',
  NotAllowed: 'An administrator has not allowed this app to ask for this',
};

export interface ReasonCopy {
  readonly title: string;
  readonly body: string;
}

const REASONS: Readonly<Record<string, ReasonCopy>> = {
  invalid_request: { title: 'This sign-in link is not valid', body: 'The app sent a link the workspace cannot read. Close this window and try again from the app.' },
  invalid_grant_id: { title: 'This sign-in link is not valid', body: 'The app asked for something this workspace does not offer. Close this window and try again from the app.' },
  [LOCAL_REASONS.framed]: { title: 'Open this in its own window', body: 'A sign-in window cannot be shown inside another page, where it could be disguised. Close this and start again from the app.' },
  [LOCAL_REASONS.link]: { title: 'This sign-in link is not valid', body: 'Close this window and try again from the app.' },
  unknown_client: { title: 'This app is not registered here', body: 'This workspace does not know the app that sent you. Ask the app, or your administrator, which workspace it works with.' },
  client_disabled: { title: 'This app is turned off', body: 'An administrator of this workspace has turned this app off.' },
  origin_not_registered: { title: 'This app opened from an address it did not register', body: 'For your safety nothing was sent to it. Close this window.' },
  redirect_not_registered: { title: 'This app asked to return to an address it did not register', body: 'For your safety nothing was sent to it. Close this window.' },
  [LOCAL_REASONS.targetMismatch]: { title: 'This app opened from an address it did not register', body: 'For your safety nothing was sent to it. Close this window.' },
  unsupported_challenge_method: { title: 'This app is out of date', body: 'It does not use the post-quantum sign-in this workspace requires.' },
  attempt_unknown: { title: 'This sign-in was already used', body: 'Close this window and start again from the app.' },
  attempt_expired: { title: 'This sign-in took too long', body: 'For your safety a sign-in lasts one minute. Close this window and start again from the app.' },
  stale_session: { title: 'Sign in again here', body: 'An outside app can only be allowed right after you sign in with your password or passkey in this window. Close this window and start again from the app.' },
  use_not_permitted: { title: 'Your role cannot use outside apps', body: 'Ask an administrator of this workspace for the "Sign in to outside apps" permission.' },
  rate_limited: { title: 'Too many attempts', body: 'Wait a minute, then start again from the app.' },
  [LOCAL_REASONS.opener]: { title: 'Open this from the app', body: 'This window answers the app that opened it, and none did, or it did not answer. Close this window and start again from the app.' },
};

const FALLBACK: ReasonCopy = { title: 'Something went wrong', body: 'Nothing was shared with the app. Close this window and start again from the app.' };

export function reasonCopy(reason: string): ReasonCopy {
  return REASONS[reason] ?? FALLBACK;
}
