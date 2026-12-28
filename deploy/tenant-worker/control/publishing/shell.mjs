/**
 * The page at a workspace's own address: a fixed document of ours that frames the published page,
 * which runs on its own domain. Nothing an author writes is in it but the title and description,
 * escaped; it has no script, and its policy allows none. The frame is given no permission, so what
 * runs in it cannot use a security key, whatever the page's own headers say.
 */
import { slugHost } from "../tenant-domains.mjs";
import { publishedOrigin } from "./config.mjs";

/** What the framed page may do. Never `allow=`: a permission is something a frame is given. */
export const FRAME_SANDBOX = "allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation";

/** Where a visitor reports a page. "Sign in" is the app itself (PUBLIC_ORIGIN), where members' links and an installed app open. */
export const REPORT_ADDRESS = "security@avarok.net";

const STYLE = `:root{color-scheme:light dark}
*{box-sizing:border-box}
html,body{height:100%;margin:0}
body{display:flex;flex-direction:column;font:13px/1.4 system-ui,sans-serif;background:#fff;color:#33343d}
.strip{display:flex;flex-wrap:wrap;gap:2px 12px;align-items:center;justify-content:space-between;padding:0 12px;border-bottom:1px solid #d9d9e0;background:#f4f4f7}
.strip p{margin:0;padding:6px 0;overflow-wrap:anywhere;min-width:0}
.strip nav{display:flex;flex-wrap:wrap;gap:0 16px}
.strip a{color:inherit;display:inline-flex;align-items:center;min-height:32px;text-underline-offset:2px}
.strip a:focus-visible{outline:2px solid currentColor;outline-offset:2px}
iframe{flex:1;width:100%;min-height:0;border:0;background:Canvas}
@media (max-width:600px),(pointer:coarse){.strip a{min-height:44px}.strip p{padding-bottom:0}}
@media (prefers-color-scheme:dark){body{background:#17171c;color:#d6d6de}.strip{background:#202027;border-color:#34343e}}`;

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** The node's address a request names: `/x/` for `/x/` and `/x/index.html`, or null. */
export function pageAddress(pathname) {
  const folder = pathname.endsWith("/index.html") ? pathname.slice(0, -"index.html".length) : pathname;
  return /^\/([a-z0-9-]+\/)*$/.test(folder) ? folder : null;
}

/** A CSP source for exactly `text`. */
async function hashSource(text) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
}

export async function shell({ title, description, workspace, page, app, origin, frame }) {
  const report = `mailto:${REPORT_ADDRESS}?subject=${encodeURIComponent(`Report a published page: ${page}`)}`;
  const e = escapeHtml;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(title)}</title>
${description === "" ? "" : `<meta name="description" content="${e(description)}">\n`}<link rel="canonical" href="${e(page)}">
<style>${STYLE}</style>
</head>
<body>
<div class="strip"><p>Published by <b>${e(workspace)}</b> · not the Citadel app</p><nav aria-label="Citadel"><a href="${e(app)}">Sign in</a><a href="${e(report)}">Report this page</a></nav></div>
<iframe src="${e(frame)}" title="${e(title)}" sandbox="${FRAME_SANDBOX}" referrerpolicy="strict-origin"></iframe>
</body>
</html>
`;
  const csp = `default-src 'none'; style-src ${await hashSource(STYLE)}; frame-src ${origin}; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`;
  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": csp,
      "permissions-policy": "publickey-credentials-get=(), publickey-credentials-create=(), camera=(), microphone=(), geolocation=()",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
      "cache-control": "no-cache",
    },
  });
}

/**
 * The shell for a plain request to a workspace's host, or null when there is no published page at
 * its address: the caller then answers as it does any other request. A workspace's custom domain
 * sends visitors to its address here, the only one its page lets frame it.
 */
export async function publishedPage(io, cfg, { slug, path, custom }, request) {
  if (cfg.publishedDomain === null || (request.method !== "GET" && request.method !== "HEAD")) return null;
  const address = pageAddress(path);
  if (address === null) return null;
  const row = await io.publishedPages.shown(slug, address);
  if (row === null) return null;
  const page = `https://${slugHost(cfg, slug)}${address}`;
  const { search } = new URL(request.url);
  if (custom) return new Response(null, { status: 307, headers: { location: `${page}${search}`, "cache-control": "no-store" } });
  const origin = publishedOrigin(cfg.publishedDomain, slug);
  const answer = await shell({ ...row, page, app: `${cfg.publicOrigin}/`, origin, frame: `${origin}${address}${search}` });
  return request.method === "HEAD" ? new Response(null, answer) : answer;
}
