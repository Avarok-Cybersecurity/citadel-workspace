/**
 * Published pages, on their own domain. One object per workspace holds the pages it has published
 * now; a request to `<slug>.<PUBLISHED_DOMAIN>` is answered from that object and nowhere else.
 * What each address answers was decided when the page was put here (the workspace server's
 * `deployment::Placement`), so nothing is interpreted: an address is known or it is not.
 */
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import { SiteStore } from "./site-store.mjs";
import { answered, notFound, siteConfig, slugOf } from "./answer.mjs";

const siteOf = (env, slug) => env.SITE.get(env.SITE.idFromName(slug));

export default {
  async fetch(request, env) {
    const cfg = siteConfig(env);
    const url = new URL(request.url);
    const slug = slugOf(url.hostname, cfg);
    if (slug === null || !["GET", "HEAD"].includes(request.method)) return notFound(cfg, slug);
    const file = await siteOf(env, slug).at(url.pathname);
    return file === null ? notFound(cfg, slug) : answered(cfg, slug, file, request);
  },
};

/**
 * The one way in, for the workspaces' Worker (its PUBLISHED binding): put a page up, take one
 * down, ask which release is up. No method returns a page's bytes.
 */
export class PublishIntake extends WorkerEntrypoint {
  place(slug, mount, placement) {
    return siteOf(this.env, slug).place(mount, placement);
  }

  live(slug, mount) {
    return siteOf(this.env, slug).live(mount);
  }

  remove(slug, mount) {
    return siteOf(this.env, slug).remove(mount);
  }
}

/** One workspace's published pages. */
export class PublishedSite extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new SiteStore(ctx.storage);
  }

  at(address) {
    return this.store.at(address);
  }

  place(mount, placement) {
    this.store.place(mount, placement);
  }

  live(mount) {
    return this.store.live(mount);
  }

  remove(mount) {
    this.store.remove(mount);
  }
}
