/**
 * Configuration, responses and request reading for the control plane.
 */
import { turnPool } from "./turn/pool-config.mjs";
import { assertBillingSettings, deploymentOf } from "./deployment.mjs";
import { stagingProofConfig } from "./staging-proof.mjs";
import { wtConfig } from "./wt/config.mjs";
import { publishedDomain } from "./publishing/config.mjs";

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const refuse = (error, detail, status) => json({ error, detail }, status);
/** What an `/api/*` path that is not a route answers; also every operator refusal (operator.mjs). */
export const noSuchRoute = () => refuse("not-found", "no such route", 404);

export function required(env, name) {
  const value = env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set`);
  return value;
}

/** A var that is exactly "on" or "off": anything else is a misconfiguration, not a default. */
function onOff(env, name) {
  const value = required(env, name);
  if (value !== "on" && value !== "off") throw new Error(`${name} is on or off`);
  return value === "on";
}

/** Whether `request` asks to become a WebSocket (the only thing a tenant host answers). */
export const isWebSocketUpgrade = (request) => (request.headers.get("upgrade") ?? "").toLowerCase() === "websocket";

/**
 * The refusal for a socket a browser opened from a page that is not the UI, or null to accept it.
 * A browser always names the opening page in `Origin` (`null` for a sandboxed or opaque one); a
 * native client (the agent, the CLI) names none and is accepted. The UI's origins are the
 * deployment's ALLOWED_ORIGINS, the same list the control API trusts (readJson), compared exactly.
 * The workspace's own host is accepted too, exactly and over https only: it serves the pq-oauth
 * consent pop-up (ui.mjs), whose in-page agent dials this socket. Another tenant's host is not.
 */
export function socketOriginRefused(request, cfg) {
  const origin = request.headers.get("origin");
  if (origin === null || cfg.allowedOrigins.includes(origin)) return null;
  if (origin === `https://${new URL(request.url).host}`) return null;
  return refuse("cross-origin", "a workspace accepts sockets from its own site only", 403);
}

/** A tenant host serves one thing, the workspace's WebSocket; anything else is told only that. */
export const upgradeRequired = () =>
  new Response("a workspace is reached over a WebSocket", {
    status: 426,
    headers: { upgrade: "websocket", "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });

/** A var that must be declared but may be empty (an empty meta tag is a real setting). */
function declared(env, name) {
  const value = env[name];
  if (typeof value !== "string") throw new Error(`${name} is not set (it may be empty)`);
  return value;
}

/** The page's own shape check (citadel-workspaces resolve-url.ts LOOPBACK_ORIGIN_SHAPE). */
const LOOPBACK_ORIGIN_SHAPE = /^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/;
/** An origin the agent answered on before WebTransport: ws(s) to loopback, with its port. */
const OLD_WEBSOCKET_ORIGIN = /^wss?:\/\/(?:127\.0\.0\.1|localhost):([1-9][0-9]{0,4})\/?$/;

/** What is wrong with a LOOPBACK_AGENT_ORIGIN, and the [vars] line that fixes it (scripts/lib/loopback-origin.sh). */
export function loopbackOriginProblem(value) {
  const old = OLD_WEBSOCKET_ORIGIN.exec(value);
  if (old) return `LOOPBACK_AGENT_ORIGIN='${value}' is the old WebSocket origin; the agent is now reached over WebTransport. Set LOOPBACK_AGENT_ORIGIN = "https://127.0.0.1:${old[1]}" in wrangler.toml [vars].`;
  return `LOOPBACK_AGENT_ORIGIN='${value}' must be exactly https://127.0.0.1:<port>, with no path. Set LOOPBACK_AGENT_ORIGIN = "https://127.0.0.1:12345" (the released agent's port) in wrangler.toml [vars].`;
}
/** BRIDGE: the page's own shape check for it (citadel-workspaces loopback-bridge.ts). */
const LOOPBACK_BRIDGE_SHAPE = /^wss:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/;
/** docker/ui/16-validate-runtime-vars.sh: a host or IP, optionally :port. */
const SERVER_ADDRESS_SHAPE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?$/;

function uiConfig(env) {
  const loopbackAgent = required(env, "LOOPBACK_AGENT_ORIGIN");
  // It goes into the CSP and a meta tag verbatim; a value the page rejects is silently ignored.
  if (!LOOPBACK_ORIGIN_SHAPE.test(loopbackAgent)) throw new Error(loopbackOriginProblem(loopbackAgent));
  // BRIDGE: declared, may be empty (no bridge); removing the bridge deletes these three lines.
  const loopbackBridge = declared(env, "LOOPBACK_BRIDGE_ORIGIN");
  if (loopbackBridge !== "" && !LOOPBACK_BRIDGE_SHAPE.test(loopbackBridge)) throw new Error("LOOPBACK_BRIDGE_ORIGIN is a bare wss://host:port or empty");
  const defaultServer = declared(env, "DEFAULT_WORKSPACE_SERVER");
  if (defaultServer !== "" && !SERVER_ADDRESS_SHAPE.test(defaultServer)) {
    throw new Error("DEFAULT_WORKSPACE_SERVER is a host[:port] or empty");
  }
  // Cloudflare Web Analytics' site token: a Worker secret, like the TURN keys, so the repo holds no
  // high-entropy value; unset means no beacon (local proofs, self-hosting). control/ui.mjs injects it.
  const webAnalyticsToken = optional(env, "WEB_ANALYTICS_TOKEN");
  if (webAnalyticsToken !== null && !/^[0-9a-f]{32}$/.test(webAnalyticsToken)) {
    throw new Error("WEB_ANALYTICS_TOKEN is a 32-hex-digit site token");
  }
  // The landing page names itself canonical by it (control/ui.mjs landingHeaders).
  const publicOrigin = required(env, "PUBLIC_ORIGIN");
  return { loopbackAgent, loopbackBridge, defaultServer, webAnalyticsToken, publicOrigin, wtEdges: wtConfig(env).wtEdges };
}

export const optional = (env, name) => (env[name] === undefined || env[name] === "" ? null : env[name]);

/**
 * An ML-DSA-65 public key secret (3904 lowercase hex characters, as `telemetry-read keygen` and
 * `operator-key keygen` print one), or null when it is unset. A secret, though public, so
 * wrangler.toml carries no value for it.
 */
function mldsaPublicKey(env, name) {
  const key = optional(env, name);
  if (key !== null && !/^[0-9a-f]{3904}$/.test(key.trim())) {
    throw new Error(`${name} is an ML-DSA-65 public key: 3904 lowercase hex characters`);
  }
  return key === null ? null : key.trim();
}

/** `well-known-citadel.schema.json`'s bounds on `issued_at` (Unix seconds). */
const ISSUED_AT_RANGE = [1700000000, 4102444800];

/**
 * work.avarok.net's issuer key (sign-in-with-citadel.md §7): the secret CONTROL_SERVER_KEY_SEED
 * (64 lowercase hex characters), null when unset -- the issuer's routes then refuse and nothing is
 * signed; it is never generated -- and the var CONTROL_SERVER_KEY_ISSUED_AT, required, changed
 * only together with the key so every isolate serves the same document.
 */
function issuerConfig(env) {
  const issuedAt = Number(required(env, "CONTROL_SERVER_KEY_ISSUED_AT"));
  if (!Number.isInteger(issuedAt) || issuedAt < ISSUED_AT_RANGE[0] || issuedAt > ISSUED_AT_RANGE[1]) {
    throw new Error(`CONTROL_SERVER_KEY_ISSUED_AT is Unix seconds from ${ISSUED_AT_RANGE[0]} to ${ISSUED_AT_RANGE[1]}`);
  }
  const seed = optional(env, "CONTROL_SERVER_KEY_SEED");
  if (seed !== null && !/^[0-9a-f]{64}$/.test(seed.trim())) {
    throw new Error("CONTROL_SERVER_KEY_SEED is 32 bytes as 64 lowercase hex characters");
  }
  return { seedHex: seed === null ? null : seed.trim(), issuedAt };
}

/**
 * Where members' relay credentials come from (control/ice.mjs): our own servers (TURN_POOL,
 * turn/pool-config.mjs), and Cloudflare Realtime TURN, whose key id and API token are optional
 * secrets that work only together. The credentials' lifetime is a var, required whatever is set.
 */
export function turnConfig(env) {
  const ttl = Number(required(env, "TURN_CREDENTIAL_TTL_SECONDS"));
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86400) throw new Error("TURN_CREDENTIAL_TTL_SECONDS is an integer from 60 to 86400");
  const keyId = optional(env, "TURN_KEY_ID");
  const token = optional(env, "TURN_KEY_API_TOKEN");
  const both = keyId !== null && token !== null;
  if (!both && keyId !== token) console.warn("[tenant] only one of TURN_KEY_ID and TURN_KEY_API_TOKEN is set: no Cloudflare relay credentials are minted");
  return { ttl, servers: turnPool(env), cloudflare: both ? { keyId, token } : null };
}

/**
 * What this deployment is, from `env`. Vars (wrangler.toml) are required: the Worker refuses to
 * run without them. Secrets are optional: a route whose secret is missing answers 503.
 */
export function config(env) {
  const pendingTtl = Number(required(env, "CHECKOUT_TTL_SECONDS"));
  // Stripe accepts a Checkout expiry between 30 minutes and 24 hours from creation.
  if (!Number.isInteger(pendingTtl) || pendingTtl < 1800 || pendingTtl > 86400) {
    throw new Error("CHECKOUT_TTL_SECONDS is an integer from 1800 to 86400");
  }
  const deployment = deploymentOf(required(env, "DEPLOYMENT"));
  assertBillingSettings(deployment, env);
  const controlHost = required(env, "CONTROL_HOST");
  const turnstileSiteKey = required(env, "TURNSTILE_SITE_KEY");
  const stagingProof = stagingProofConfig(deployment, env);
  return {
    deployment,
    controlHost,
    publishedDomain: publishedDomain(env), // where published pages run, or null (publishing/config.mjs)
    publicOrigin: required(env, "PUBLIC_ORIGIN"),
    allowedOrigins: required(env, "ALLOWED_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean),
    pathRouting: onOff(env, "TENANT_PATH_ROUTING"),
    // A tenant's object answers a plain GET with its stats (connections, row counts,
    // entitlements, a claim-code fingerprint) only when this is on: for the local proofs, never
    // in production, where a tenant host answers WebSocket upgrades and nothing else.
    diagnostics: onOff(env, "TENANT_DIAGNOSTICS"),
    // The page learns the deployment from its meta tags (control/ui.mjs pageMeta): tenants live
    // under the control host, and the wizard offers paid plans only where billing is on.
    ui: {
      ...uiConfig(env),
      tenantDomain: controlHost,
      turnstileSiteKey,
      deployment: deployment.name,
      billing: deployment.billing,
      indexable: deployment.indexable,
      // Empty unless the staging password's proof is on: the page offers its field only then.
      stagingProofSalt: stagingProof?.salt ?? "",
    },
    checkoutTtl: pendingTtl,
    turnstileSiteKey, // public: the widget's site key, sent to every visitor (discovery.mjs)
    stagingProof, // the staging password's proof at /create, or null: off everywhere but a configured staging
    turnstile: optional(env, "TURNSTILE_SECRET") ? { secret: env.TURNSTILE_SECRET, hostnames: required(env, "TURNSTILE_HOSTNAMES") } : null,
    stripeKey: optional(env, "STRIPE_SECRET_KEY"),
    ...wtConfig(env), // WT_ROUTES, the edges' origin for the CSP, each edge relay's secret (wt/config.mjs)
    webhookSecret: optional(env, "STRIPE_WEBHOOK_SECRET"),
    // The customer portal configuration (bpc_...) to open. Never Stripe's default: the Stripe
    // account is shared with another product, whose default portal would then be shown to
    // Citadel customers. Unset, the portal route answers 503.
    portalConfiguration: optional(env, "STRIPE_PORTAL_CONFIGURATION"),
    // Avarok support's key (control/support.mjs). Unset, its routes answer 503; deploy.sh refuses.
    supportPublicKey: mldsaPublicKey(env, "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY"),
    // The coupon admin's key (control/coupon-admin.mjs), separate from support's, so a support-read
    // key can never issue a coupon. Unset, the admin routes answer 503.
    adminPublicKey: mldsaPublicKey(env, "CITADEL_ADMIN_MLDSA_PUBLIC_KEY"),
    // The owner's operator key (control/operator.mjs). Unset, its routes answer as if absent.
    operatorPublicKey: mldsaPublicKey(env, "CITADEL_OPERATOR_MLDSA_PUBLIC_KEY"),
    issuer: issuerConfig(env),
  };
}

/** The body's bytes, refused past `limit` bytes whatever the Content-Length claims. */
export async function readBytes(request, limit) {
  const claimed = Number(request.headers.get("content-length") ?? "0");
  if (claimed > limit) return { error: refuse("too-large", `bodies here are at most ${limit} bytes`, 413) };
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength > limit) return { error: refuse("too-large", `bodies here are at most ${limit} bytes`, 413) };
  return { bytes };
}

/** The body as text, refused past `limit` bytes (readBytes). */
export async function readText(request, limit) {
  const read = await readBytes(request, limit);
  return read.error ? read : { text: new TextDecoder().decode(read.bytes) };
}

/**
 * A same-origin JSON body: the browser's Origin must be one of ours (a form or a page elsewhere
 * cannot post here), the type JSON, the size small, the value an object.
 */
export async function readJson(request, cfg, limit) {
  const origin = request.headers.get("origin");
  if (!origin || !cfg.allowedOrigins.includes(origin)) {
    return { error: refuse("cross-origin", "this API answers its own site only", 403) };
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return { error: refuse("malformed-request", "the body is JSON", 415) };
  }
  const read = await readText(request, limit);
  if (read.error) return read;
  try {
    const value = JSON.parse(read.text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("not an object");
    return { value };
  } catch {
    return { error: refuse("malformed-request", "the body is one JSON object", 400) };
  }
}
