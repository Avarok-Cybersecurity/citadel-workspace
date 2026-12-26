/** What the create-workspace flow asks the tenant control plane, and what it is told (control-plane-client.ts). */
import type { BillingInterval, TierId } from './tiers';
import type { CouponPreviewAnswer, CouponPreviewRequest } from './coupon-preview';

export type UnavailableReason = 'invalid' | 'reserved' | 'taken';

export type SlugAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: UnavailableReason | undefined };

/**
 * The human check a creation carries: Turnstile's token, or -- on staging only -- the staging
 * password proof (staging-proof.ts). Exactly one; the control plane refuses a body with neither.
 */
export type HumanCheckFields =
  | { readonly turnstile_token: string; readonly staging_proof?: never }
  | { readonly staging_proof: string; readonly turnstile_token?: never };

export type CreateTenantRequest = CreateTenantFields & HumanCheckFields;

export interface CreateTenantFields {
  readonly slug: string;
  readonly display_name: string;
  readonly tier: TierId;
  readonly interval?: BillingInterval;
  readonly seats?: number;
  readonly storage_blocks?: number;
  /** 50-link packs for the workspace's shared pool; paid tiers only, like storage_blocks. */
  readonly link_packs?: number;
  /** 5000-document packs for the workspace's chat documents; Business only. */
  readonly chat_document_packs?: number;
  /** The Customer Terms version the person accepted; the control plane refuses any but the current one. */
  readonly accepted_customer_terms_version: number;
  readonly reservation_token?: string;
  /** A code the visitor applied; paid tiers only. The control plane judges it again at creation. */
  readonly coupon_code?: string;
}

export type CreateTenantResult =
  | { readonly kind: 'created'; readonly claimCode: string; readonly workspaceHost: string; readonly reissue: Reissue | undefined }
  | { readonly kind: 'checkout'; readonly checkoutUrl: string; readonly reservationToken: string | undefined; readonly reissue: Reissue | undefined };

/** What lets this browser ask for a new claim code; `until` (Unix seconds) once one has been shown. */
export interface Reissue {
  readonly secret: string;
  readonly until: number | undefined;
}

/** A claim code issued again: the one before it no longer works. */
export interface NewClaimCode {
  readonly claimCode: string;
  readonly reissueUntil: number;
}

export type TenantStatus =
  | { readonly status: 'pending' }
  | { readonly status: 'active'; readonly claimCode: string | undefined; readonly workspaceHost: string | undefined; readonly reissueUntil: number | undefined };

export interface ControlPlane {
  checkSlug(slug: string, signal?: AbortSignal): Promise<SlugAvailability>;
  createTenant(request: CreateTenantRequest): Promise<CreateTenantResult>;
  tenantStatus(slug: string, sessionId: string, signal?: AbortSignal): Promise<TenantStatus>;
  /** The tier `slug` is on now, as the registry holds it: what the webhook last applied (public). */
  tenantTier(slug: string, signal?: AbortSignal): Promise<TierId>;
  /** A Stripe Billing Portal address for `slug`, for the holder of its claim code. */
  openPortal(slug: string, claimCode: string): Promise<string>;
  /** A new claim code for `slug`, for the browser that created it and holds its re-issue secret. */
  reissueClaimCode(slug: string, secret: string): Promise<NewClaimCode>;
  /** What a code would do to a plan. Refusals are answers, not throws; only an abort throws. */
  previewCoupon(request: CouponPreviewRequest, signal?: AbortSignal): Promise<CouponPreviewAnswer>;
}
