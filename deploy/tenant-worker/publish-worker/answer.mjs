/**
 * What the published pages' domain says around a page: which workspace a host is, and the headers
 * every answer carries. Pure.
 */
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** The Worker's vars, each required: there is no default domain, framer or indexing. */
export function siteConfig(env) {
  const { PUBLISHED_DOMAIN: domain, WORKSPACE_DOMAIN: workspaces, INDEXABLE: indexable } = env;
  if (!HOST.test(domain ?? "")) throw new Error(`PUBLISHED_DOMAIN ${JSON.stringify(domain)} is not a host name`);
  if (!HOST.test(workspaces ?? "")) throw new Error(`WORKSPACE_DOMAIN ${JSON.stringify(workspaces)} is not a host name`);
  if (indexable !== "on" && indexable !== "off") throw new Error(`INDEXABLE is on or off, not ${JSON.stringify(indexable)}`);
  return { domain, workspaces, indexable: indexable === "on" };
}

/** The workspace a host is, or null: `<slug>.<domain>`, one label. */
export function slugOf(hostname, { domain }) {
  const host = hostname.toLowerCase();
  if (!host.endsWith(`.${domain}`)) return null;
  const label = host.slice(0, -domain.length - 1);
  return LABEL.test(label) ? label : null;
}

/**
 * On every answer. A page's scripts may do what a page's scripts do, on this origin; they may not
 * ask for a security key, here or in a frame, and only the workspace's own page may frame them.
 */
export function pageHeaders(cfg, slug) {
  const framer = slug === null ? "'none'" : `https://${slug}.${cfg.workspaces}`;
  return {
    "content-security-policy": `frame-ancestors ${framer}`,
    "permissions-policy": "publickey-credentials-get=(), publickey-credentials-create=()",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "origin-agent-cluster": "?1",
    ...(cfg.indexable ? {} : { "x-robots-tag": "noindex, nofollow" }),
  };
}

/** `file`, or 304 when the visitor already has it. Always revalidated: a page taken down is gone at once. */
export function answered(cfg, slug, file, request) {
  const etag = `"${file.release}-${file.n}"`;
  const headers = { ...pageHeaders(cfg, slug), "cache-control": "no-cache", etag };
  const held = (request.headers.get("if-none-match") ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  if (held.includes(etag)) return new Response(null, { status: 304, headers });
  const body = request.method === "HEAD" ? null : file.text;
  return new Response(body, { headers: { ...headers, "content-type": file.mediaType } });
}

export const notFound = (cfg, slug) =>
  new Response("There is no page at this address.\n", {
    status: 404,
    headers: { ...pageHeaders(cfg, slug), "cache-control": "no-store", "content-type": "text/plain; charset=utf-8" },
  });
