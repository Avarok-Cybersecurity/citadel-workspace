/**
 * What the pop-up reads from its own link (docs/contracts/pq-oauth/pq-oauth.md §2.1). The kernel
 * parses the whole query itself (`AuthorizeRequest::parse`, the one parser) when the page posts it
 * unchanged as the attempt; the page reads only what it needs before that answer: where the result
 * goes and the `state` it carries back. Pure.
 */

/** Where the answer goes: the opener's origin (proved by the handshake) or a registered redirect. */
export type ReturnTarget =
  | { readonly mode: 'web_message'; readonly origin: string }
  | { readonly mode: 'query'; readonly redirectUri: string };

export interface PopupLink {
  /** The query exactly as the app wrote it, without the leading `?`: the attempt's body. */
  readonly query: string;
  readonly state: string;
  readonly target: ReturnTarget;
}

const STATE_SHAPE: RegExp = /^[A-Za-z0-9_-]{16,64}$/;

export class PopupLinkError extends Error {
  constructor(detail: string) {
    super(`This sign-in link is not valid: ${detail}`);
    this.name = 'PopupLinkError';
  }
}

function once(params: URLSearchParams, key: string): string | null {
  const values: string[] = params.getAll(key);
  if (values.length > 1) throw new PopupLinkError(`${key} appears more than once`);
  return values[0] ?? null;
}

function required(params: URLSearchParams, key: string): string {
  const value: string | null = once(params, key);
  if (value === null || value === '') throw new PopupLinkError(`${key} is missing`);
  return value;
}

/** An exact `https` origin (scheme, host, optional port; nothing after). */
function exactHttpsOrigin(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PopupLinkError('origin is not a URL');
  }
  if (url.protocol !== 'https:' || url.origin !== value) throw new PopupLinkError('origin must be an exact https origin');
  return value;
}

function httpsRedirect(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PopupLinkError('redirect_uri is not a URL');
  }
  if (url.protocol !== 'https:' || url.hash !== '') throw new PopupLinkError('redirect_uri must be https, without a fragment');
  return value;
}

function targetOf(params: URLSearchParams): ReturnTarget {
  const mode: string = required(params, 'response_mode');
  const origin: string | null = once(params, 'origin');
  const redirect: string | null = once(params, 'redirect_uri');
  if (mode === 'web_message' && origin !== null && redirect === null) return { mode, origin: exactHttpsOrigin(origin) };
  if (mode === 'query' && redirect !== null && origin === null) return { mode, redirectUri: httpsRedirect(redirect) };
  throw new PopupLinkError('response_mode must be web_message with origin, or query with redirect_uri');
}

/** `search` is `location.search`: empty, or starting with `?`. */
export function readPopupLink(search: string): PopupLink {
  const query: string = search.startsWith('?') ? search.slice(1) : search;
  if (query === '') throw new PopupLinkError('it carries no request');
  const params: URLSearchParams = new URLSearchParams(query);
  const state: string = required(params, 'state');
  if (!STATE_SHAPE.test(state)) throw new PopupLinkError('state must be 16 to 64 base64url characters');
  return { query, state, target: targetOf(params) };
}

/** The origin a target answers to, for comparison with the kernel's `return_origin`. */
export function originOfTarget(target: ReturnTarget): string {
  return target.mode === 'web_message' ? target.origin : new URL(target.redirectUri).origin;
}
