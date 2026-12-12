/**
 * The pop-up's messages to the app's window (contract §2.3 step 4), as
 * `citadel-identity::oauth::PopupMessage` defines them (wire_resource.rs): tagged by `type`, a
 * result carries exactly one of `code` or `error`. That crate is the source; these mirror it,
 * and popup-messages.test.ts pins the shapes to the contract's examples. Pure.
 */

export const POPUP_HELLO = 'citadel-oauth-hello' as const;
export const POPUP_ACK = 'citadel-oauth-ack' as const;
export const POPUP_RESULT = 'citadel-oauth-result' as const;

export interface PopupHello { readonly type: typeof POPUP_HELLO; readonly state: string }
export interface PopupAck { readonly type: typeof POPUP_ACK; readonly state: string }
export type PopupResult =
  | { readonly type: typeof POPUP_RESULT; readonly state: string; readonly iss: string; readonly code: string }
  | { readonly type: typeof POPUP_RESULT; readonly state: string; readonly iss: string; readonly error: string };

/** How the person ended it: allowed with a code, or turned it down. */
export type ConsentOutcome =
  | { readonly kind: 'authorized'; readonly code: string; readonly iss: string }
  | { readonly kind: 'denied'; readonly iss: string };

export const ACCESS_DENIED = 'access_denied' as const;

export function helloFor(state: string): PopupHello {
  return { type: POPUP_HELLO, state };
}

export function resultFor(state: string, outcome: ConsentOutcome): PopupResult {
  return outcome.kind === 'authorized'
    ? { type: POPUP_RESULT, state, iss: outcome.iss, code: outcome.code }
    : { type: POPUP_RESULT, state, iss: outcome.iss, error: ACCESS_DENIED };
}

/** Exactly `{type: "citadel-oauth-ack", state}`: any other key, or a different state, is not an ack. */
export function isAckFor(data: unknown, state: string): boolean {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const keys: string[] = Object.keys(data).sort();
  if (keys.length !== 2 || keys[0] !== 'state' || keys[1] !== 'type') return false;
  const record: Record<string, unknown> = data as Record<string, unknown>;
  return record.type === POPUP_ACK && record.state === state;
}

/** `redirect_uri?code&state&iss`, or `error=access_denied` in place of `code` (contract §2.3). */
export function redirectFor(redirectUri: string, state: string, outcome: ConsentOutcome): string {
  const url: URL = new URL(redirectUri);
  if (outcome.kind === 'authorized') url.searchParams.set('code', outcome.code);
  else url.searchParams.set('error', ACCESS_DENIED);
  url.searchParams.set('state', state);
  url.searchParams.set('iss', outcome.iss);
  return url.toString();
}
