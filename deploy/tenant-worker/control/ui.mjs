/**
 * The UI, served from this Worker's static assets on the control host. It replaces the nginx
 * image (docker/ui/nginx.conf.template) for the hosted deployment, so it sends what that image
 * sent -- the same security headers, the same cache rules per kind of file, the same index.html
 * meta tags filled in -- plus what hosting here adds: Turnstile allowed by the CSP, the control
 * plane switched on, and HSTS (nginx sat behind a TLS terminator that owned it; this is that
 * terminator's origin now).
 *
 * No I/O of its own: the assets binding is passed in.
 */

import { completionOrigins } from "./sign-in-clients.mjs";
import ROUTE_PATHS from "../../../citadel-workspaces/src/app-route-paths.json" with { type: "json" };
import WT_FALLBACK_PORTS from "../../../citadel-workspace-internal-service/wt-fallback-ports.json" with { type: "json" };
import { CONTENT_SIGNAL, ROBOTS_PATH, withContentSignal } from "./content-signal.mjs";

/** Cloudflare Turnstile: its script and its challenge iframe (the creation flow's widget). */
export const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com";

/**
 * Cloudflare Web Analytics: the edge injects its beacon script from the first origin into every
 * HTML page, and the beacon reports to the second. Cookie-less, page views and load timings only.
 * Without these the policy blocked the injected script on every page load.
 */
export const WEB_ANALYTICS_SCRIPT_ORIGIN = "https://static.cloudflareinsights.com";
export const WEB_ANALYTICS_REPORT_ORIGIN = "https://cloudflareinsights.com";

/**
 * Hosted workspaces (`<org>.work.avarok.net`), which the in-page agent dials itself as
 * `wss://<host>/` (citadel-workspaces/src/lib/workspace-address.ts TENANT_HOST). One label under
 * our own suffix, TLS only: never a bare `wss:` scheme, which would let a script reach any host.
 */
export const TENANT_WORKSPACE_SOCKETS = "wss://*.work.avarok.net";

/** Where the page finds the control plane (dispatch.mjs answers `/api/*` on this host). */
export const CONTROL_PLANE_PATH = "/api";

/**
 * Where a page may submit a form: itself, and every return of "Sign in with Citadel"
 * (sign-in-clients.mjs, the allowlist's SSOT). The /sign-in page ends by POSTing the one-time code to
 * the client's return; under `form-action 'self'` the browser blocked that POST for every client
 * off this origin (synchronized.work). Policy-wide, not per route: the service worker serves every
 * navigation from its cached copy of "/", headers included.
 */
export const FORM_ACTIONS = ["'self'", ...completionOrigins()].join(" ");

/**
 * The visitor's agent over WebTransport: `loopbackAgent` (LOOPBACK_AGENT_ORIGIN), then 127.0.0.1 on
 * each UDP port the agent falls back to when the system refuses that one (the agent's own list,
 * wt-fallback-ports.json; nginx.conf.template names the same, scripts/check-wt-fallback-origins.mjs).
 * None without an agent origin.
 */
export function loopbackAgentOrigins(loopbackAgent) {
  if (!loopbackAgent) return [];
  const fallbacks = WT_FALLBACK_PORTS.map((port) => `https://127.0.0.1:${port}`);
  return [loopbackAgent, ...fallbacks.filter((origin) => origin !== loopbackAgent)];
}

/**
 * The policy nginx sends, with Turnstile added. `loopbackAgent` with its fallback ports (and, while it
 * lasts, `loopbackBridge`) are the only off-origin sockets the page may open, the very values it dials; scripts/check-preview-
 * csp-matches-production.mjs holds this, nginx's and vite's PRODUCTION_CSP to one policy.
 * `pairingOrigin` is the UI's own site (PUBLIC_ORIGIN): the consent pop-up, served on a workspace's host,
 * pairs through that site's drop box (citadel-pairing-origin). Empty where the page is that site.
 */
export function contentSecurityPolicy(loopbackAgent, loopbackBridge, pairingOrigin) {
  const connect = ["'self'", pairingOrigin, ...loopbackAgentOrigins(loopbackAgent), loopbackBridge, TENANT_WORKSPACE_SOCKETS, WEB_ANALYTICS_REPORT_ORIGIN].filter(Boolean).join(" ");
  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' ${TURNSTILE_ORIGIN} ${WEB_ANALYTICS_SCRIPT_ORIGIN}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect}`,
    `frame-src ${TURNSTILE_ORIGIN}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    `form-action ${FORM_ACTIONS}`,
  ].join("; ");
}

/** The headers every UI response carries, whatever the file (nginx: every location). */
export function securityHeaders(loopbackAgent, loopbackBridge, pairingOrigin) {
  return {
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), microphone=(self), camera=(self), display-capture=(self)",
    "content-security-policy": contentSecurityPolicy(loopbackAgent, loopbackBridge, pairingOrigin),
  };
}

/**
 * Cache policy and, where the default is wrong, content type, per path -- nginx's locations, in
 * its order of precedence (exact matches, then the `.wasm` regex, then the `/assets/` prefix).
 * `strict` marks paths nginx served without the SPA fallback: a miss there is a 404, never
 * index.html (which would otherwise be cached a year under a hashed asset's name).
 */
export function fileRule(pathname) {
  if (pathname === "/sw.js") return { cache: "no-cache, no-store, must-revalidate", strict: false };
  if (pathname === LANDING_MARKDOWN_PATH) return { cache: "public, no-cache", type: "text/markdown; charset=utf-8", strict: true };
  if (pathname === "/manifest.webmanifest") {
    return { cache: "public, max-age=3600", type: "application/manifest+json", strict: false };
  }
  // The WASM client's URL is stable while its bytes change: revalidate, never `immutable`.
  if (/\.wasm$/i.test(pathname)) return { cache: "public, no-cache", type: "application/wasm", strict: true };
  // Vite's content-hashed bundles.
  if (pathname.startsWith("/assets/")) return { cache: "public, max-age=31536000, immutable", strict: true };
  // index.html (and the SPA fallback) names the hashed bundles, so it must revalidate.
  return { cache: "public, no-cache", strict: false };
}

/** The public landing page: the one page crawlers and answer engines are told about. */
export const LANDING_PATH = "/";
/** Its Markdown version (public/index.md): the same landing text, for readers that ask for Markdown. */
export const LANDING_MARKDOWN_PATH = "/index.md";

/**
 * What the landing page and its Markdown version say about themselves and nothing else does: the
 * content signals (content-signal.mjs, also in robots.txt) and, by RFC 8288, the canonical
 * URL, which the page pairs with its Markdown alternate. "/" answers by Accept
 * (landingMarkdownWanted), so caches must key on it. Every other path is the app a signed-in
 * person uses, which carries none of these.
 */
export function landingHeaders(publicOrigin, markdown) {
  const canonical = `<${publicOrigin}${LANDING_PATH}>; rel="canonical"`;
  return {
    "content-signal": CONTENT_SIGNAL,
    link: markdown ? canonical : `${canonical}, <${publicOrigin}${LANDING_MARKDOWN_PATH}>; rel="alternate"; type="text/markdown"`,
    vary: "Accept",
  };
}

/**
 * Whether a request for the landing page asks for its Markdown version: Accept names text/markdown
 * (what an answer engine sends). Content negotiation on the request's own Accept header, never on
 * who is asking: every user agent that sends the same Accept gets the same bytes.
 */
export function landingMarkdownWanted(request) {
  return /(^|[\s,])text\/markdown(\s*(;|,|$))/i.test(request.headers.get("accept") ?? "");
}

const ROUTE_PATTERNS = Object.entries(ROUTE_PATHS)
  .filter(([name]) => name !== "$comment")
  .map(([, path]) => path.split("/").filter(Boolean));

/**
 * Whether the app renders `pathname` (citadel-workspaces/src/app-route-paths.json, the table the
 * router mounts). A trailing slash is the route without it, as the router treats it.
 */
export function isAppRoute(pathname) {
  const segments = pathname.split("/").filter(Boolean);
  return ROUTE_PATTERNS.some(
    (pattern) => pattern.length === segments.length && pattern.every((p, i) => p.startsWith(":") || p === segments[i]),
  );
}

/** The one HTML file the build emits; every app route is served from it. */
const SHELL_PATH = "/index.html";
/**
 * pq-oauth's consent pop-up: its own HTML entry (vite.oauth-consent.config.ts), which the assets
 * layer serves without `.html` (it redirects the suffixed path here). A page, not a made-up URL.
 */
export const OAUTH_CONSENT_PAGE = "/oauth-consent";

/** The values index.html's empty meta tags are given (nginx's sub_filter lines). */
export function pageMeta(ui) {
  return {
    "citadel-loopback-agent": ui.loopbackAgent,
    "citadel-loopback-bridge": ui.loopbackBridge,
    "citadel-default-server": ui.defaultServer,
    "citadel-control-plane": CONTROL_PLANE_PATH,
    "citadel-pairing-origin": ui.publicOrigin, // the UI's own drop box, for the pq-oauth pop-up
  };
}

const isHtml = (response) => (response.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html");

/**
 * The Web Analytics beacon, placed in the page by this Worker rather than injected by the edge.
 * The service worker serves every later visit from its own cache, which the edge never sees, so
 * edge injection counted first visits only; a beacon in the page itself is cached with it.
 */
export function webAnalyticsBeacon(token) {
  return `<script defer src="${WEB_ANALYTICS_SCRIPT_ORIGIN}/beacon.min.js" data-cf-beacon='{"token":"${token}"}'></script>`;
}

/**
 * The route a page is being shown at, or null when it is fetched to be stored. The service worker
 * precaches "/" and serves that copy for EVERY route, so its fetch (a browser fetch, which carries a
 * Sec-Fetch-Mode other than "navigate") must not keep anything meant for "/" alone -- the landing
 * headers included. Workbox looks its copy up with the navigation's own headers, so a copy stored
 * with `Vary: Accept` never matched: every visit to "/" went to the network, and failed offline.
 * Nor is that fetch negotiated, so its answer truly does not vary. A request with
 * no Sec-Fetch-Mode comes from outside a browser (a crawler, curl) and asks for the document at its
 * path, so it gets what a person navigating there gets: anything else would show crawlers a page
 * people never see.
 */
export function shownRoute(request) {
  const mode = request.headers.get("sec-fetch-mode");
  return mode === null || mode === "navigate" ? new URL(request.url).pathname : null;
}

/**
 * Fills the page's meta tags in, adds the analytics beacon, and drops each `[data-route]` element
 * belonging to another route (the landing hero's preload), as the page is streamed.
 */
function withMeta(response, meta, analyticsToken, route) {
  let rewriter = new HTMLRewriter().on("[data-route]", {
    element: (el) => {
      if (el.getAttribute("data-route") !== route) el.remove();
    },
  });
  if (analyticsToken) {
    rewriter = rewriter.on("head", {
      element: (el) => {
        el.append(webAnalyticsBeacon(analyticsToken), { html: true });
      },
    });
  }
  for (const [name, content] of Object.entries(meta)) {
    rewriter = rewriter.on(`meta[name="${name}"]`, {
      element: (el) => {
        el.setAttribute("content", content);
      },
    });
  }
  return rewriter.transform(response);
}

/**
 * A UI request: `assets` is the Worker's static-assets binding, `ui` the deployment's
 * `{loopbackAgent, loopbackBridge, defaultServer, webAnalyticsToken, publicOrigin}` (config()).
 */
export async function serveUi(assets, ui, request) {
  if (!assets) throw new Error("the ASSETS binding is not configured (wrangler.toml [assets])");
  const url = new URL(request.url);
  const route = shownRoute(request);
  const markdown = route === LANDING_PATH && landingMarkdownWanted(request);
  const served = markdown ? new URL(LANDING_MARKDOWN_PATH, url) : url;
  const rule = fileRule(served.pathname);
  const found = await assets.fetch(markdown ? new Request(served, request) : request);
  // The SPA fallback answers a missing hashed bundle or binary with index.html; nginx 404'd those.
  const missing = rule.strict && isHtml(found);
  // A path no route renders still gets the shell, so the app shows its not-found page, but as a
  // 404: crawlers must not index every made-up URL as a copy of the landing page.
  const unrouted = !missing && isHtml(found) && url.pathname !== SHELL_PATH && url.pathname !== OAUTH_CONSENT_PAGE && !isAppRoute(url.pathname);
  const robots = url.pathname === ROBOTS_PATH && found.ok && !isHtml(found);
  const file = robots ? new Response(withContentSignal(await found.text()), found) : found;
  const body = missing ? new Response("not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } }) : file;
  const response = new Response(body.body, unrouted ? { status: 404, headers: body.headers } : body);
  for (const [name, value] of Object.entries(securityHeaders(ui.loopbackAgent, ui.loopbackBridge, ui.publicOrigin))) response.headers.set(name, value);
  if (!missing) {
    response.headers.set("cache-control", rule.cache);
    if (rule.type) response.headers.set("content-type", rule.type);
  } else {
    response.headers.set("cache-control", "no-store");
  }
  const twin = served.pathname === LANDING_MARKDOWN_PATH;
  if ((route === LANDING_PATH || twin) && !missing) {
    for (const [name, value] of Object.entries(landingHeaders(ui.publicOrigin, twin))) response.headers.set(name, value);
  }
  if (missing || !isHtml(response)) return response;
  // The page already carries the beacon (above), so the edge must not add a second one; no-transform
  // is the header Cloudflare honours for that. Caching is unchanged.
  if (ui.webAnalyticsToken) response.headers.set("cache-control", `${rule.cache}, no-transform`);
  return withMeta(response, pageMeta(ui), ui.webAnalyticsToken, route);
}
