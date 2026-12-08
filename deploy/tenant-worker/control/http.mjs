/**
 * Configuration, responses and request reading for the control plane.
 */

export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

export const refuse = (error, detail, status) => json({ error, detail }, status);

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
 */
export function socketOriginRefused(request, cfg) {
  const origin = request.headers.get("origin");
  if (origin === null || cfg.allowedOrigins.includes(origin)) return null;
  return refuse("cross-origin", "a workspace accepts sockets from its own site only", 403);
}

/** Set by the WebTransport edge (deploy/wt-edge/src/upstream.rs, the other end of these names). */
export const EDGE_CLIENT_ADDRESS_HEADER = "x-citadel-edge-client-ip";
export const EDGE_SECRET_HEADER = "x-citadel-edge-secret";
const IP_SHAPE = /^[0-9a-fA-F:.]{2,45}$/;

/**
 * The address a socket's client connects from (plan R6, D2). Behind the WebTransport edge,
 * Cloudflare sees the edge, so the edge names the client in a header, believed only with the edge
 * secret both sides hold (WT_EDGE_SECRET). Without that secret configured, no claim is believed
 * and nothing is refused: the address is Cloudflare's. With it, a claim that does not carry it is
 * refused, so a client cannot choose its own address by sending the header itself.
 * Returns `{ ip }` or `{ refusal }`.
 */
export function clientAddress(request, cfg) {
  const direct = { ip: request.headers.get("cf-connecting-ip") };
  const claimed = request.headers.get(EDGE_CLIENT_ADDRESS_HEADER);
  const presented = request.headers.get(EDGE_SECRET_HEADER);
  if ((claimed === null && presented === null) || cfg.edgeSecret === null) return direct;
  if (claimed === null || presented === null || !IP_SHAPE.test(claimed) || !sameSecret(presented, cfg.edgeSecret)) {
    return { refusal: refuse("edge-unauthenticated", "a forwarded client address needs the edge's secret", 403) };
  }
  return { ip: claimed };
}

function sameSecret(presented, expected) {
  const [a, b] = [new TextEncoder().encode(presented), new TextEncoder().encode(expected)];
  return a.byteLength === b.byteLength && crypto.subtle.timingSafeEqual(a, b);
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
const LOOPBACK_ORIGIN_SHAPE = /^wss:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?:[0-9]{1,5}$/;
/** docker/ui/16-validate-runtime-vars.sh: a host or IP, optionally :port. */
const SERVER_ADDRESS_SHAPE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?(:[0-9]{1,5})?$/;

function uiConfig(env) {
  const loopbackAgent = required(env, "LOOPBACK_AGENT_ORIGIN");
  // It goes into the CSP and a meta tag verbatim; a value the page rejects is silently ignored.
  if (!LOOPBACK_ORIGIN_SHAPE.test(loopbackAgent)) throw new Error("LOOPBACK_AGENT_ORIGIN is a bare wss://host:port");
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
  return { loopbackAgent, defaultServer, webAnalyticsToken, publicOrigin };
}

function edgeSecret(env) {
  const value = optional(env, "WT_EDGE_SECRET");
  if (value !== null && !/^[0-9a-f]{64,}$/.test(value)) throw new Error("WT_EDGE_SECRET is at least 64 hex digits");
  return value;
}

export const optional = (env, name) => (env[name] === undefined || env[name] === "" ? null : env[name]);

/**
 * Avarok support's ML-DSA-65 public key (control/support.mjs): 1952 bytes as 3904 lowercase hex
 * characters, as `telemetry-read keygen` prints it. A secret, though public, so wrangler.toml
 * carries no value for it; unset, the support routes answer 503, and deploy.sh refuses to deploy.
 */
function supportPublicKey(env) {
  return mldsaPublicKey(env, "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY");
}

/** An ML-DSA-65 public key secret (3904 lowercase hex characters), or null when it is unset. */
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
 * Cloudflare Realtime TURN (control/ice.mjs): the key's id and API token are secrets, and
 * without both no relay credentials are minted (members are told so); the credentials' lifetime
 * is a var, required whether or not the secrets are set.
 */
export function turnConfig(env) {
  const ttl = Number(required(env, "TURN_CREDENTIAL_TTL_SECONDS"));
  if (!Number.isInteger(ttl) || ttl < 60 || ttl > 86400) throw new Error("TURN_CREDENTIAL_TTL_SECONDS is an integer from 60 to 86400");
  const keyId = optional(env, "TURN_KEY_ID");
  const token = optional(env, "TURN_KEY_API_TOKEN");
  if (keyId === null || token === null) {
    if (keyId !== token) console.warn("[tenant] only one of TURN_KEY_ID and TURN_KEY_API_TOKEN is set: no relay credentials are minted");
    return null;
  }
  return { keyId, token, ttl };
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
  return {
    controlHost: required(env, "CONTROL_HOST"),
    publicOrigin: required(env, "PUBLIC_ORIGIN"),
    allowedOrigins: required(env, "ALLOWED_ORIGINS").split(",").map((o) => o.trim()).filter(Boolean),
    pathRouting: onOff(env, "TENANT_PATH_ROUTING"),
    // A tenant's object answers a plain GET with its stats (connections, row counts,
    // entitlements, a claim-code fingerprint) only when this is on: for the local proofs, never
    // in production, where a tenant host answers WebSocket upgrades and nothing else.
    diagnostics: onOff(env, "TENANT_DIAGNOSTICS"),
    ui: uiConfig(env),
    checkoutTtl: pendingTtl,
    // Public: the widget's site key, sent to every visitor (discovery.mjs).
    turnstileSiteKey: required(env, "TURNSTILE_SITE_KEY"),
    turnstile: optional(env, "TURNSTILE_SECRET")
      ? { secret: env.TURNSTILE_SECRET, hostnames: required(env, "TURNSTILE_HOSTNAMES") }
      : null,
    stripeKey: optional(env, "STRIPE_SECRET_KEY"),
    // Shared with the WebTransport edge (clientAddress); unset, no forwarded address is believed.
    edgeSecret: edgeSecret(env),
    webhookSecret: optional(env, "STRIPE_WEBHOOK_SECRET"),
    // The customer portal configuration (bpc_...) to open. Never Stripe's default: the Stripe
    // account is shared with another product, whose default portal would then be shown to
    // Citadel customers. Unset, the portal route answers 503.
    portalConfiguration: optional(env, "STRIPE_PORTAL_CONFIGURATION"),
    supportPublicKey: supportPublicKey(env),
    // The coupon admin's key (control/coupon-admin.mjs), separate from support's, so a support-read
    // key can never issue a coupon. Unset, the admin routes answer 503.
    adminPublicKey: mldsaPublicKey(env, "CITADEL_ADMIN_MLDSA_PUBLIC_KEY"),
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
