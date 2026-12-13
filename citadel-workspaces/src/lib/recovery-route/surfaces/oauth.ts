/**
 * Ways out of the "Sign in with Citadel" pop-up (src/oauth-popup/).
 *
 * A sign-in that failed is tried again with what was typed, or the field is fixed first; the
 * passkey button sits beside it in the form. A refusal ends this window's sign-in for good: the
 * attempt is single-use, so the only way on is to close the window and start again from the app,
 * which the refusal's own words say. The pop-up has no workspace session to send an admin request
 * on, so a role that may not use outside apps is told to ask an admin rather than offered a button
 * that cannot reach one.
 */
import type { DeclaredPlan } from '../route';

const CLOSE = { kind: 'acknowledge', why: 'final-outcome' } as const;

export const OAUTH_SURFACES = {
  'oauth.sign-in-failed': { cause: 'user', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [{ kind: 'fix-input' }] },
  'oauth.refused': { cause: 'peer', presentation: 'inline', primary: CLOSE, alternatives: [] },
  'oauth.use-not-permitted': { cause: 'policy', presentation: 'inline', primary: CLOSE, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;

export type OAuthRefusalSurface = 'oauth.refused' | 'oauth.use-not-permitted';

/** The surface that answers a refusal's reason code. */
export const oauthRefusalSurface = (reason: string): OAuthRefusalSurface =>
  reason === 'use_not_permitted' ? 'oauth.use-not-permitted' : 'oauth.refused';
