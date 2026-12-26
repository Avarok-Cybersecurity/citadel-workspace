/**
 * The tenant control plane, as the create-workspace flow sees it.
 *
 * Same origin, at the base path the deployment publishes (control-plane-config.ts,
 * normally `/api`) -- so the page's `connect-src 'self'` already covers
 * it and no CORS is involved. The transport is injected (`FetchLike`) so every
 * branch below is testable against a scripted response, with no network and no
 * module mocking.
 *
 * Every response is parsed, not trusted. A body that does not have the shape the
 * contract promises is an error with a sentence a visitor can read, never an
 * `undefined` that surfaces three screens later.
 */
import { TIERS, type Tier, type TierId } from './tiers';
import { ControlPlaneError } from './control-plane-error';
import type {
  ControlPlane, CreateTenantRequest, CreateTenantResult, NewClaimCode, Reissue, SlugAvailability, TenantStatus, UnavailableReason,
} from './control-plane-types';
import { answerFromBody, answerFromError, type CouponPreviewAnswer, type CouponPreviewRequest } from './coupon-preview';

export { ControlPlaneError };
export * from './control-plane-types';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** The only place a paid signup may be sent. Anything else in `checkout_url` is refused. */
export const CHECKOUT_ORIGIN: string = 'https://checkout.stripe.com';

/** The only place "Manage subscription" may send an owner. Anything else in `portal_url` is refused. */
export const PORTAL_ORIGIN: string = 'https://billing.stripe.com';

const NOT_CONFIGURED: string =
  'Creating a workspace is not available yet. Please try again later.';
const UNREACHABLE: string =
  'Could not reach Citadel. Check your connection and try again.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value: unknown = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function optionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value: unknown = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function malformed(what: string): ControlPlaneError {
  return new ControlPlaneError(502, `Citadel sent an unexpected reply (${what}). Please try again.`, undefined);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return undefined;
  }
}

async function send(fetchFn: FetchLike, url: string, init: RequestInit): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, headers: { Accept: 'application/json', ...init.headers } });
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ControlPlaneError(0, UNREACHABLE, undefined);
  }
  const body: unknown = await readJson(response);
  if (!response.ok) {
    // The control plane answers `{ error: <code>, detail: <sentence> }`: the
    // sentence is for the visitor, the code for logs and for callers that word
    // a refusal themselves.
    const code: string | undefined = isRecord(body) ? optionalString(body, 'error') : undefined;
    if (response.status === 503) throw new ControlPlaneError(503, NOT_CONFIGURED, code);
    const stated: string | undefined = isRecord(body) ? optionalString(body, 'detail') ?? code : undefined;
    throw new ControlPlaneError(response.status, stated ?? `Request failed (${response.status}).`, code);
  }
  if (!isRecord(body)) throw malformed('not an object');
  return body;
}

function parseAvailability(body: Record<string, unknown>): SlugAvailability {
  if (body.available === true) return { available: true };
  if (body.available !== false) throw malformed('availability');
  const reason: unknown = body.reason;
  const known: UnavailableReason | undefined =
    reason === 'invalid' || reason === 'reserved' || reason === 'taken' ? reason : undefined;
  return { available: false, reason: known };
}

function hasOrigin(candidate: string, origin: string): boolean {
  try {
    return new URL(candidate).origin === origin;
  } catch {
    return false;
  }
}

export function isCheckoutUrl(candidate: string): boolean {
  return hasOrigin(candidate, CHECKOUT_ORIGIN);
}

function parsePortal(body: Record<string, unknown>): string {
  const portalUrl: string | undefined = optionalString(body, 'portal_url');
  if (portalUrl === undefined || !hasOrigin(portalUrl, PORTAL_ORIGIN)) throw malformed('billing portal address');
  return portalUrl;
}

function reissueOf(body: Record<string, unknown>): Reissue | undefined {
  const secret: string | undefined = optionalString(body, 'reissue_secret');
  return secret === undefined ? undefined : { secret, until: optionalNumber(body, 'reissue_until') };
}

function parseNewCode(body: Record<string, unknown>): NewClaimCode {
  const claimCode: string | undefined = optionalString(body, 'claim_code');
  const reissueUntil: number | undefined = optionalNumber(body, 'reissue_until');
  if (claimCode === undefined || reissueUntil === undefined) throw malformed('new claim code');
  return { claimCode, reissueUntil };
}

function parseCreated(body: Record<string, unknown>): CreateTenantResult {
  const checkoutUrl: string | undefined = optionalString(body, 'checkout_url');
  if (checkoutUrl !== undefined) {
    if (!isCheckoutUrl(checkoutUrl)) throw malformed('checkout address');
    return { kind: 'checkout', checkoutUrl, reservationToken: optionalString(body, 'reservation_token'), reissue: reissueOf(body) };
  }
  const claimCode: string | undefined = optionalString(body, 'claim_code');
  const workspaceHost: string | undefined = optionalString(body, 'workspace_host');
  if (claimCode === undefined || workspaceHost === undefined) throw malformed('new workspace');
  return { kind: 'created', claimCode, workspaceHost, reissue: reissueOf(body) };
}

function parseTier(body: Record<string, unknown>): TierId {
  const tier: unknown = body.tier;
  const known: Tier | undefined = TIERS.find((t: Tier): boolean => t.id === tier);
  if (known === undefined) throw malformed('tier');
  return known.id;
}

function parseStatus(body: Record<string, unknown>): TenantStatus {
  if (body.status === 'pending') return { status: 'pending' };
  if (body.status !== 'active') throw malformed('status');
  return {
    status: 'active',
    claimCode: optionalString(body, 'claim_code'),
    workspaceHost: optionalString(body, 'workspace_host'),
    reissueUntil: optionalNumber(body, 'reissue_until'),
  };
}

export function createControlPlane(fetchFn: FetchLike, base: string): ControlPlane {
  return {
    async checkSlug(slug: string, signal?: AbortSignal): Promise<SlugAvailability> {
      const body: Record<string, unknown> = await send(fetchFn, `${base}/slug/${encodeURIComponent(slug)}`, {
        method: 'GET',
        signal,
      });
      return parseAvailability(body);
    },
    async createTenant(request: CreateTenantRequest): Promise<CreateTenantResult> {
      const body: Record<string, unknown> = await send(fetchFn, `${base}/tenants`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(request),
      });
      return parseCreated(body);
    },
    async tenantStatus(slug: string, sessionId: string, signal?: AbortSignal): Promise<TenantStatus> {
      const query: string = new URLSearchParams({ session_id: sessionId }).toString();
      const body: Record<string, unknown> = await send(
        fetchFn,
        `${base}/tenants/${encodeURIComponent(slug)}/status?${query}`,
        { method: 'GET', signal },
      );
      return parseStatus(body);
    },
    async tenantTier(slug: string, signal?: AbortSignal): Promise<TierId> {
      return parseTier(await send(fetchFn, `${base}/tenants/${encodeURIComponent(slug)}/status`, { method: 'GET', signal }));
    },
    async openPortal(slug: string, claimCode: string): Promise<string> {
      // The code is the owner's proof: in the body, never the URL, where it
      // would reach logs, history and referrers.
      const body: Record<string, unknown> = await send(fetchFn, `${base}/tenants/${encodeURIComponent(slug)}/portal`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claim_code: claimCode }),
      });
      return parsePortal(body);
    },
    async reissueClaimCode(slug: string, secret: string): Promise<NewClaimCode> {
      // In the body, like the claim code: a URL reaches logs and history.
      return parseNewCode(await send(fetchFn, `${base}/tenants/${encodeURIComponent(slug)}/claim-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reissue_secret: secret }),
      }));
    },
    async previewCoupon(request: CouponPreviewRequest, signal?: AbortSignal): Promise<CouponPreviewAnswer> {
      try {
        const body: Record<string, unknown> = await send(fetchFn, `${base}/coupons/preview`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request),
          signal,
        });
        return answerFromBody(body);
      } catch (error: unknown) {
        return answerFromError(error);
      }
    },
  };
}
