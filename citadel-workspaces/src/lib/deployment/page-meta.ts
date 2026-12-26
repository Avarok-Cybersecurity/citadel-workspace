/**
 * What the deployment serving this page says about itself, in `<meta>` tags.
 *
 * index.html carries each tag EMPTY. Whoever serves the page fills them in: the hosted Worker
 * (deploy/tenant-worker/control/ui.mjs) from its wrangler.toml env, so staging and production each
 * describe themselves from their own config; the docker nginx image from its environment; the
 * vite dev and preview servers from their own explicit value (src/build/dev-page-meta.ts). The
 * same mechanism as the control plane and the loopback agent (control-plane-config.ts).
 *
 * A tag the code needs and finds empty is an ERROR, never a guess: guessing the production domain
 * on a staging page would send a staging visitor to production. The one exception is
 * `citadel-deployment`, where empty is the meaningful "not served by the hosted Worker".
 */

export const TENANT_DOMAIN_META: string = 'citadel-tenant-domain';
export const TURNSTILE_SITE_KEY_META: string = 'citadel-turnstile-site-key';
export const DEPLOYMENT_META: string = 'citadel-deployment';
export const BILLING_META: string = 'citadel-billing';
export const STAGING_PROOF_SALT_META: string = 'citadel-staging-proof-salt';

export type MetaSource = { querySelector(selector: string): { getAttribute(name: string): string | null } | null };

export type Deployment = 'production' | 'staging';
export type Billing = 'enabled' | 'disabled';

/** Two or more lowercase DNS labels, e.g. `work.avarok.net`. */
const DOMAIN_SHAPE: RegExp = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
/** Turnstile site keys: `0x4AAAA...` (real) or `1x0000...AA` (Cloudflare's testing keys). */
const SITE_KEY_SHAPE: RegExp = /^[0-9A-Za-z_-]{10,100}$/;

function content(doc: MetaSource, name: string): string {
  return (doc.querySelector(`meta[name="${name}"]`)?.getAttribute('content') ?? '').trim();
}

function required(doc: MetaSource, name: string, shape: RegExp): string {
  const value: string = content(doc, name);
  if (value === '') throw new Error(`<meta name="${name}"> is empty: this page was served without its deployment's value`);
  if (!shape.test(value)) throw new Error(`<meta name="${name}"> is not a valid value: ${JSON.stringify(value)}`);
  return value;
}

/** The domain hosted workspaces live under (`<slug>.<domain>`). Throws when the page has none. */
export function readTenantDomain(doc: MetaSource): string {
  return required(doc, TENANT_DOMAIN_META, DOMAIN_SHAPE);
}

/** The Turnstile widget's public site key for this deployment. Throws when the page has none. */
export function readTurnstileSiteKey(doc: MetaSource): string {
  return required(doc, TURNSTILE_SITE_KEY_META, SITE_KEY_SHAPE);
}

/** `production` or `staging` when the hosted Worker served this page; undefined when it did not. */
export function readDeployment(doc: MetaSource): Deployment | undefined {
  const value: string = content(doc, DEPLOYMENT_META);
  if (value === '') return undefined;
  if (value === 'production' || value === 'staging') return value;
  throw new Error(`<meta name="${DEPLOYMENT_META}"> is production, staging or empty, not ${JSON.stringify(value)}`);
}

/** Whether this deployment takes payments. Throws when the page does not say. */
export function readBilling(doc: MetaSource): Billing {
  const value: string = content(doc, BILLING_META);
  if (value === 'enabled' || value === 'disabled') return value;
  throw new Error(`<meta name="${BILLING_META}"> is enabled or disabled, not ${JSON.stringify(value)}`);
}

/** 32 bytes as 64 lowercase hex characters: the staging proof's salt (onboarding/staging-proof.ts). */
const SALT_SHAPE: RegExp = /^[0-9a-f]{64}$/;

/**
 * The salt the staging password proof is computed with, or undefined when this page offers no
 * proof: only a staging page whose Worker has the proof configured fills the tag. Anything else in
 * the tag is an error, not an offer.
 */
export function readStagingProofSalt(doc: MetaSource): string | undefined {
  const value: string = content(doc, STAGING_PROOF_SALT_META);
  if (value === '') return undefined;
  if (!SALT_SHAPE.test(value)) throw new Error(`<meta name="${STAGING_PROOF_SALT_META}"> is not 64 lowercase hex characters`);
  return value;
}

/**
 * The salt to offer the staging password proof with, or undefined: only on a page that says it is
 * the staging deployment AND carries a salt. Production never offers it, whatever its tags say.
 */
export function stagingProofOffer(doc: MetaSource): string | undefined {
  if (readDeployment(doc) !== 'staging') return undefined;
  return readStagingProofSalt(doc);
}

/** This page's tenant domain (the browser's `document`). */
export function pageTenantDomain(): string {
  return readTenantDomain(document);
}
