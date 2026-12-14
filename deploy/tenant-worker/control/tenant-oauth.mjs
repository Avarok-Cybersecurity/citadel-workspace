/**
 * pq-oauth on a tenant host (docs/contracts/pq-oauth/pq-oauth.md §1): the app-facing endpoints
 * `/.citadel/oauth/*` and the discovery documents, answered by the tenant's kernel (server-wasm
 * `oauth.rs`) through the object's `oauth` RPC; and `/.citadel/authorize`, the consent pop-up,
 * served from the UI's assets on the workspace's own host (D2).
 *
 * The Worker routes here before the tenant host's "WebSocket only" refusal (dispatch.mjs). It
 * decides nothing about tokens: it reads the request into plain facts, limits the rate per caller,
 * and writes the kernel's answer back with the kernel's CORS decision.
 */

import { admissionAnswer } from "./discovery.mjs";
import { OAUTH_CONSENT_PAGE } from "./ui.mjs";

export const OAUTH_PREFIX = "/.citadel/oauth/";
export const AUTHORIZE_PATH = "/.citadel/authorize";
export const DISCOVERY_PATHS = new Set(["/.well-known/citadel-oauth", "/.well-known/openid-configuration"]);
/** The UI's consent entry (control/ui.mjs), served for `/.citadel/authorize`. */
export const CONSENT_ENTRY = OAUTH_CONSENT_PAGE;
/**
 * What the consent page loads from its own host (its worker must be same-origin): the hashed
 * bundles, the codec, the agent's wasm and the fonts. Public build output, served as the UI is.
 */
export const CONSENT_ASSET_PREFIXES = ["/assets/", "/workspace-codec/", "/wasm/", "/fonts/"];
/** The consent page's up-front question (the main sign-in's discovery): does this workspace ask for a check? */
export const ADMISSION_PATH = "/api/admission";
export const ADMISSION_PREFIX = `${ADMISSION_PATH}/`;

/** The kernel refuses larger bodies too (external_apps::http::MAX_BODY_BYTES); this bounds the read. */
export const OAUTH_BODY_LIMIT = 16 * 1024;
/** Requests one caller may make to the endpoints in one window, per tenant object. */
export const OAUTH_RATE_LIMIT = 60;
export const OAUTH_RATE_WINDOW_MS = 60 * 1000;

/** Whether `path` on a tenant host is pq-oauth's. */
export function oauthRoute(path) {
  if (path === AUTHORIZE_PATH) return "consent";
  if (CONSENT_ASSET_PREFIXES.some((prefix) => path.startsWith(prefix))) return "consent-asset";
  if (path === ADMISSION_PATH || path.startsWith(ADMISSION_PREFIX)) return "admission";
  if (DISCOVERY_PATHS.has(path) || path.startsWith(OAUTH_PREFIX)) return "endpoint";
  return null;
}

const errorBody = (error, detail) => JSON.stringify({ error, error_description: detail });

function answerHeaders(allowOrigin) {
  const headers = {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    vary: "Origin",
  };
  if (allowOrigin) {
    headers["access-control-allow-origin"] = allowOrigin;
    headers["access-control-expose-headers"] = "content-type";
  }
  return headers;
}

/**
 * A CORS preflight. It may name any origin: whether a browser lets the page read the real answer
 * is the kernel's per-client decision on that answer, and a preflight reveals nothing.
 */
export function preflight(request) {
  const origin = request.headers.get("origin");
  if (!origin) return new Response(null, { status: 204 });
  return new Response(null, {
    status: 204,
    headers: {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "600",
      vary: "Origin",
    },
  });
}

/** The request as the kernel takes it, or `{ refusal }` for a body over the limit. */
export async function callOf(request, path) {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > OAUTH_BODY_LIMIT) return { refusal: tooLarge() };
  const body = request.method === "POST" ? await request.text() : "";
  if (new TextEncoder().encode(body).length > OAUTH_BODY_LIMIT) return { refusal: tooLarge() };
  return {
    call: {
      method: request.method,
      path,
      authorization: request.headers.get("authorization"),
      origin: request.headers.get("origin"),
      body,
    },
  };
}

const tooLarge = () => new Response(errorBody("invalid_request", "the body is too large"), { status: 413, headers: answerHeaders(null) });

/** The kernel's answer (server-wasm `oauth.rs`: JSON text of `{status, body, allow_origin}`) as a Response. */
export function responseOf(answerText) {
  const answer = JSON.parse(answerText);
  return new Response(answer.body, { status: answer.status, headers: answerHeaders(answer.allow_origin) });
}

/** A fixed-window limit per caller, in the object's memory: a restart forgets it, which only loosens it once. */
export class OAuthRateLimit {
  constructor(limit, windowMs) {
    if (!Number.isInteger(limit) || limit <= 0 || !Number.isInteger(windowMs) || windowMs <= 0) {
      throw new Error("OAuthRateLimit needs a positive limit and window");
    }
    this.limit = limit;
    this.windowMs = windowMs;
    this.windows = new Map();
  }

  /** Whether `caller` may make one more request at `nowMs`. */
  admits(caller, nowMs) {
    const window = Math.floor(nowMs / this.windowMs);
    const seen = this.windows.get(caller);
    if (this.windows.size > 10_000) {
      for (const [key, entry] of this.windows) if (entry.window !== window) this.windows.delete(key);
    }
    if (!seen || seen.window !== window) {
      this.windows.set(caller, { window, count: 1 });
      return true;
    }
    seen.count += 1;
    return seen.count <= this.limit;
  }
}

export const rateLimited = () =>
  new Response(errorBody("rate_limited", "too many requests; try again in a minute"), {
    status: 429,
    headers: { ...answerHeaders(null), "retry-after": "60" },
  });

/** The consent page never renders inside another site's frame (clickjacking a grant). */
export function unframeable(page) {
  const headers = new Headers(page.headers);
  const policy = headers.get("content-security-policy");
  // Added to the page's policy, never in place of it (serveUi's carries script-src, connect-src and
  // Turnstile's frame-src); any other frame-ancestors gives way, since the first one would win.
  const directives = (policy ?? "").split(";").map((d) => d.trim()).filter((d) => d !== "" && !/^frame-ancestors(\s|$)/i.test(d));
  headers.set("content-security-policy", [...directives, "frame-ancestors 'none'"].join("; "));
  headers.set("x-frame-options", "DENY");
  return new Response(page.body, { status: page.status, statusText: page.statusText, headers });
}

/**
 * One pq-oauth request on tenant `slug`'s host. `consent(request)` serves the pop-up's page; the
 * endpoints go to the object, which limits the rate per caller and asks the kernel.
 */
export async function serveOAuth(io, slug, request, path, kind, { reachable, consent, cfg }) {
  const { refusal } = await reachable(io, slug);
  if (refusal) return refusal;
  if (kind === "admission") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } });
    // Only this host's own workspace, by slug or bare (a custom domain's page knows no slug).
    if (path !== ADMISSION_PATH && path !== `${ADMISSION_PREFIX}${encodeURIComponent(slug)}`) return new Response(null, { status: 404 });
    const required = await io.tenant(slug).oauthAdmission(request.headers.get("cf-connecting-ip") ?? "unknown");
    return required === null ? rateLimited() : admissionAnswer(required, cfg, slug);
  }
  if (kind === "consent-asset") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } });
    return consent(request);
  }
  if (kind === "consent") {
    if (request.method !== "GET") return new Response(null, { status: 405, headers: { allow: "GET" } });
    const entry = new URL(request.url);
    entry.pathname = CONSENT_ENTRY;
    entry.search = "";
    return unframeable(await consent(new Request(entry, request)));
  }
  if (request.method === "OPTIONS") return preflight(request);
  if (request.method !== "GET" && request.method !== "POST") {
    return new Response(null, { status: 405, headers: { allow: "GET, POST, OPTIONS" } });
  }
  const { call, refusal: tooBig } = await callOf(request, path);
  if (tooBig) return tooBig;
  const caller = request.headers.get("cf-connecting-ip") ?? "unknown";
  const answer = await io.tenant(slug).oauth(call, caller);
  return answer === null ? rateLimited() : responseOf(answer);
}
