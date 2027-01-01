/** A workspace that publishes, and both addresses of its page: the real tenant Worker with the real published pages' Worker beside it. */
import { env } from "cloudflare:test";
import { dispatch, ioFor } from "../control/dispatch.mjs";
import { publishedHost } from "../control/publishing/host.mjs";
import { freeTenant, outbound, productionEnv, tenantRow } from "./helpers.mjs";

export const DOMAIN = "published.example";
export const PAGE = "<!DOCTYPE html><title>x</title><script>document.title = 'ran'</script>MARKER-IN-THE-PAGE";

export const placement = (over = {}) => ({
  kind: "StaticPage",
  release_id: "r1",
  title: 'Stealth "&<b>',
  description: "What we <make>",
  files: [
    { media_type: "text/html; charset=utf-8", text: PAGE },
    { media_type: "text/css; charset=utf-8", text: "p{}" },
  ],
  answers: [
    { address: "/", file: 0 },
    { address: "/index.html", file: 0 },
    { address: "/site.css", file: 1 },
  ],
  ...over,
});

/** A new workspace, called `name` if one is given, and the host object its node is given. */
export async function workspace(stem, name) {
  outbound();
  const { slug } = await freeTenant(stem, name);
  const { tenant_id: tenantId } = await tenantRow(slug);
  const host = publishedHost({
    domain: DOMAIN, intake: env.PUBLISHED, store: ioFor(env).publishedPages, nowMs: Date.now,
    tenant: () => ({ slug, tenantId, host: `${slug}.work.avarok.net` }),
  });
  return { slug, tenantId, host, put: (over) => host.publishPlace("/", JSON.stringify(placement(over))) };
}

/** The tenant Worker as production sets it (no stats on a plain request), with a published domain. */
export const visit = (url, init) => dispatch(new Request(url, { redirect: "manual", ...init }), productionEnv({ PUBLISHED_DOMAIN: DOMAIN }));
export const onW = (slug, path, init) => visit(`https://${slug}.work.avarok.net${path}`, init);
export const onP = (slug, path, init) => env.PUBLISHED_SITE.fetch(`https://${slug}.${DOMAIN}${path}`, init);
