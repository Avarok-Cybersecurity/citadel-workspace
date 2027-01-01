/**
 * One Worker, two faces. `work.avarok.net` (and any host that is not a tenant's) is the control
 * plane: `/api/*` here, the static UI (ui.mjs, the Worker's assets) otherwise. `<slug>.work.avarok.net` -- and, when
 * TENANT_PATH_ROUTING is on (`wrangler dev`, where there are no subdomains), the path `/<slug>` --
 * is that tenant's Durable Object, reached only while the registry says the tenant is active. So
 * is a tenant's custom domain (control/tenant-domains.mjs): any host that is neither, found in the
 * registry. A tenant host answers its WebSocket, `GET /.well-known/citadel` (discovery.mjs), the
 * pairing drop box under `/pair/` (pairing-routes.mjs) and pq-oauth (tenant-oauth.mjs), and shows
 * the page the workspace has published (publishing/shell.mjs).
 * The control host answers its own issuer-only document (control-identity.mjs), "Sign in with
 * Citadel" under `/sign-in/` (sign-in-routes.mjs) and the pairing drop box the UI it serves uses,
 * under `/pair/`; CONTROL_SEGMENTS keeps them off the tenants.
 */
import { Store } from "./store.mjs";
import { UsageStore } from "./usage-store.mjs";
import { AuthVersionStore } from "./auth-versions.mjs";
import { config, isWebSocketUpgrade, json, noSuchRoute, turnConfig, upgradeRequired, readJson } from "./http.mjs";
import { createTenant, openPortal, slugAvailability, tenantStatus } from "./tenants.mjs";
import { handleWebhook } from "./webhook.mjs";
import { reissueClaim } from "./claim-reissue.mjs";
import { ClaimReissueStore } from "./claim-reissue-store.mjs";
import { admissionAnywhere, admissionOf, reachable, WELL_KNOWN_PATH, wellKnownOf } from "./discovery.mjs";
import { slugHost } from "./tenant-domains.mjs";
import { serveUi } from "./ui.mjs";
import { ROBOTS_PATH } from "./content-signal.mjs";
import { noindexed, robotsDisallowAll } from "./deployment.mjs";
import { serveSupport, supportRoute } from "./support.mjs";
import { SupportStore } from "./support-store.mjs";
import { BugReportStore } from "./bug-report-store.mjs";
import { receiveBugReport } from "./bug-reports.mjs";
import { verifyAdminRequest, verifyOperatorRequest, verifySupportRequest } from "./support-verifier.mjs";
import { OperatorStore } from "./operator-store.mjs";
import { operatorRoute, serveOperator } from "./operator.mjs";
import { CouponStore } from "./coupon-store.mjs";
import { previewCoupon } from "./coupons.mjs";
import { couponAdminRoute, serveCouponAdmin } from "./coupon-admin.mjs";
import { serveControlWellKnown } from "./control-identity.mjs";
import { SignInStore } from "./sign-in-store.mjs";
import { serveSignIn, SIGN_IN_PREFIX } from "./sign-in-routes.mjs";
import { PAIR_PREFIX, servePairing, sharedBox, tenantBox } from "./pairing-routes.mjs";
import { TurnHealthStore } from "./turn/health.mjs";
import { md5, openLink } from "./turn/link.mjs";
import { oauthRoute, serveOAuth } from "./tenant-oauth.mjs";
import { receiveTurnUsage, TurnUsageStore } from "./turn/usage.mjs";
import { PublishedPagesStore } from "./publishing/store.mjs";
import { publishedPage } from "./publishing/shell.mjs";
import { receiveEdgeStatus, WtEdgeHealthStore } from "./wt/status.mjs";
import { receiveWtPairUsage, WtPairUsageStore } from "./wt/pair-usage.mjs";

/** Creation and portal bodies are a handful of short fields. */
const API_BODY_LIMIT = 4096;

export const objectFor = (env, slug) => env.WORKSPACE_V2.get(env.WORKSPACE_V2.idFromName(slug));

/** The I/O the control plane performs, in one place. */
export function ioFor(env) {
  return {
    fetch: (url, init) => fetch(url, init),
    now: () => Math.floor(Date.now() / 1000),
    nowMs: () => Date.now(),
    store: new Store(env.CONTROL_DB),
    claimReissue: new ClaimReissueStore(env.CONTROL_DB),
    usage: new UsageStore(env.CONTROL_DB),
    authVersions: new AuthVersionStore(env.CONTROL_DB),
    tenant: (slug) => objectFor(env, slug),
    pairingShard: (name) => env.PAIRING_SHARD.get(env.PAIRING_SHARD.idFromName(name)),
    support: new SupportStore(env.CONTROL_DB),
    bugReports: new BugReportStore(env.CONTROL_DB),
    verifySupport: verifySupportRequest,
    coupons: new CouponStore(env.CONTROL_DB),
    verifyAdmin: verifyAdminRequest,
    operator: new OperatorStore(env.CONTROL_DB),
    verifyOperator: verifyOperatorRequest,
    signIn: new SignInStore(env.CONTROL_DB),
    turnHealth: new TurnHealthStore(env.CONTROL_DB),
    turnUsage: new TurnUsageStore(env.CONTROL_DB),
    wtEdgeHealth: new WtEdgeHealthStore(env.CONTROL_DB),
    wtPairUsage: new WtPairUsageStore(env.CONTROL_DB),
    publishedPages: new PublishedPagesStore(env.CONTROL_DB),
    publishIntake: env.PUBLISHED, // undefined while PUBLISHED_DOMAIN is ""
    turnLinks: { open: openLink, md5 },
    random: (n) => crypto.getRandomValues(new Uint8Array(n)),
  };
}

/**
 * The first path segments that are the control plane's own on its host, never a tenant's slug
 * under TENANT_PATH_ROUTING: the API, its identity document, "Sign in with Citadel" and the pairing drop box. Each is
 * also reserved as a slug (slug.mjs), so no tenant's subdomain can take one either.
 */
export const CONTROL_SEGMENTS = new Set(["api", ".well-known", "sign-in", "pair"]);

/** Which tenant a request is for, or null when it is for the control plane. */
export function tenantFor(url, cfg) {
  const host = url.hostname.toLowerCase();
  const suffix = `.${cfg.controlHost}`;
  if (host.endsWith(suffix)) return host.slice(0, -suffix.length);
  if (cfg.pathRouting) {
    const segment = url.pathname.split("/").filter(Boolean)[0];
    if (segment !== undefined && !CONTROL_SEGMENTS.has(segment)) return segment;
  }
  return null;
}

export async function dispatch(request, env) {
  const cfg = config(env);
  const url = new URL(request.url);
  const io = ioFor(env);
  const tenant = await routeOf(io, cfg, url);
  if (tenant !== null) return toTenant(io, cfg, tenant, request, env);
  if (cfg.deployment.indexable) return controlHost(io, cfg, env, request, url);
  // A deployment kept out of search results: its own robots.txt, and the header on every answer.
  if (url.pathname === ROBOTS_PATH) return noindexed(robotsDisallowAll());
  return noindexed(await controlHost(io, cfg, env, request, url));
}

async function controlHost(io, cfg, env, request, url) {
  if (url.pathname.startsWith("/api/")) return api(io, cfg, request, url, turnConfig(env));
  if (request.method === "GET" && url.pathname === WELL_KNOWN_PATH) return serveControlWellKnown(cfg);
  if (url.pathname.startsWith(SIGN_IN_PREFIX)) return signIn(io, cfg, request, url);
  if (url.pathname.startsWith(PAIR_PREFIX)) {
    return servePairing(cfg, request, url.pathname, sharedBox(io), (origin) => isWorkspaceOrigin(io, cfg, origin));
  }
  return serveUi(env.ASSETS, cfg.ui, request);
}

/** Whether `origin` is exactly a reachable workspace's own host (a slug host or its custom domain). */
async function isWorkspaceOrigin(io, cfg, origin) {
  let url;
  try { url = new URL(origin); } catch { return false; }
  if (url.protocol !== "https:" || url.port !== "" || url.origin !== origin || url.hostname === cfg.controlHost) return false;
  const tenant = await routeOf(io, cfg, url);
  return tenant !== null && (await reachable(io, tenant.slug)).refusal === undefined;
}

/**
 * The tenant a request is for and the path within its host, or null for the control plane: its
 * subdomain, then its custom domain, then (TENANT_PATH_ROUTING) the path `/<slug>`.
 */
async function routeOf(io, cfg, url) {
  const host = url.hostname.toLowerCase();
  if (host !== cfg.controlHost && !host.endsWith(`.${cfg.controlHost}`)) {
    const slug = await io.store.slugForDomain(host);
    if (slug !== null) return { slug, path: url.pathname, custom: true };
  }
  const slug = tenantFor(url, cfg);
  if (slug === null) return null;
  const byPath = !host.endsWith(`.${cfg.controlHost}`);
  return { slug, custom: false, path: byPath ? url.pathname.slice(slug.length + 1) || "/" : url.pathname };
}

async function toTenant(io, cfg, route, request, env) {
  const { slug, path } = route;
  if (request.method === "GET" && path === WELL_KNOWN_PATH) return wellKnownOf(io, slug);
  if (path.startsWith(PAIR_PREFIX)) return servePairing(cfg, request, path, tenantBox(io, slug));
  // pq-oauth (control/tenant-oauth.mjs): the app-facing endpoints and the consent pop-up, on the
  // workspace's own host.
  const oauth = oauthRoute(path);
  if (oauth !== null) {
    const consent = (page) => serveUi(env.ASSETS, cfg.ui, page);
    return serveOAuth(io, slug, request, path, oauth, { reachable, consent, cfg });
  }
  const upgrade = isWebSocketUpgrade(request);
  // The page the workspace has published, if any, in a shell of ours (publishing/shell.mjs).
  const page = upgrade ? null : await publishedPage(io, cfg, route, request);
  if (page !== null) return cfg.deployment.indexable ? page : noindexed(page);
  // Anything else says nothing, not even whether the workspace exists.
  if (!upgrade && !cfg.diagnostics) return upgradeRequired();
  const { row, refusal } = await reachable(io, slug);
  if (refusal) return refusal;
  const object = io.tenant(slug);
  // Objects provisioned before names were passed on hold none; D1 has it (see adoptDisplayName).
  if (row.display_name) await object.adoptDisplayName(row.display_name);
  if (!upgrade) return json(await object.stats());
  // The object knows its tenant by the host it is reached at (tenantFor); a custom domain is
  // handed over as the tenant's own host.
  const own = new URL(request.url);
  if (tenantFor(own, cfg) !== slug) own.hostname = slugHost(cfg, slug);
  return object.fetch(own.href === request.url ? request : new Request(own, request));
}

async function signIn(io, cfg, request, url) {
  try {
    return await serveSignIn(io, cfg, request, url);
  } catch (e) {
    console.error(`[control] ${request.method} ${url.pathname} failed: ${e?.stack ?? e}`);
    return json({ error: "internal", detail: "the request failed" }, 500);
  }
}

async function api(io, cfg, request, url, turn) {
  const parts = url.pathname.split("/").filter(Boolean).slice(1); // after "api"
  const method = request.method;
  try {
    if (method === "GET" && parts.length === 2 && parts[0] === "slug") {
      return await slugAvailability(io, decodeURIComponent(parts[1]));
    }
    if (method === "GET" && parts.length === 1 && parts[0] === "admission") return admissionAnywhere(cfg);
    if (method === "GET" && parts.length === 2 && parts[0] === "admission") {
      return await admissionOf(io, cfg, decodeURIComponent(parts[1]));
    }
    if (method === "POST" && parts.length === 1 && parts[0] === "tenants") {
      const body = await readJson(request, cfg, API_BODY_LIMIT);
      if (body.error) return body.error;
      return await createTenant(io, cfg, body.value, request.headers.get("cf-connecting-ip"));
    }
    if (method === "GET" && parts.length === 3 && parts[0] === "tenants" && parts[2] === "status") {
      return await tenantStatus(io, cfg, parts[1], url.searchParams.get("session_id"));
    }
    if (method === "POST" && parts.length === 3 && parts[0] === "tenants" && parts[2] === "portal") {
      const body = await readJson(request, cfg, API_BODY_LIMIT);
      if (body.error) return body.error;
      return await openPortal(io, cfg, parts[1], body.value);
    }
    if (method === "POST" && parts.length === 3 && parts[0] === "tenants" && parts[2] === "claim-code") {
      const body = await readJson(request, cfg, API_BODY_LIMIT);
      if (body.error) return body.error;
      return await reissueClaim(io, cfg, parts[1], body.value, request.headers.get("cf-connecting-ip"));
    }
    if (method === "POST" && parts.length === 2 && parts[0] === "stripe" && parts[1] === "webhook") {
      return await handleWebhook(io, cfg, request);
    }
    if (method === "POST" && parts.length === 2 && parts[0] === "coupons" && parts[1] === "preview") {
      const body = await readJson(request, cfg, API_BODY_LIMIT);
      if (body.error) return body.error;
      return await previewCoupon(io, body.value, request.headers.get("cf-connecting-ip"));
    }
    if (method === "POST" && parts.length === 1 && parts[0] === "bug-reports") return await receiveBugReport(io, cfg, request);
    if (method === "POST" && parts.length === 1 && parts[0] === "turn-usage") return await receiveTurnUsage(io, turn, request);
    if (method === "POST" && parts.length === 1 && parts[0] === "wt-edge-status") return await receiveEdgeStatus(io, cfg.edgeSecrets, request);
    if (method === "POST" && parts.length === 1 && parts[0] === "wt-pair-usage") return await receiveWtPairUsage(io, cfg.edgeSecrets, request);
    const support = supportRoute(method, parts);
    if (support !== null) return await serveSupport(io, cfg, request, support);
    const admin = couponAdminRoute(method, parts);
    if (admin !== null) return await serveCouponAdmin(io, cfg, request, admin);
    const operator = operatorRoute(method, parts);
    if (operator !== null) return await serveOperator(io, cfg, request, operator);
    return noSuchRoute();
  } catch (e) {
    console.error(`[control] ${method} ${url.pathname} failed: ${e?.stack ?? e}`);
    return json({ error: "internal", detail: "the request failed; nothing was recorded" }, 500);
  }
}
