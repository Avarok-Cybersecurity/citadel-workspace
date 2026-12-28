/**
 * A workspace's published page from the workspace's object to a visitor: the real tenant Worker,
 * its host object for the node, the registry, and the real published pages' Worker beside it.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { dispatch, ioFor } from "../control/dispatch.mjs";
import { publishedHost } from "../control/publishing/host.mjs";
import { FRAME_SANDBOX, pageAddress } from "../control/publishing/shell.mjs";
import { freeTenant, outbound, productionEnv, tenantRow } from "./helpers.mjs";

const DOMAIN = "published.example";
const PAGE = "<!DOCTYPE html><title>x</title><script>document.title = 'ran'</script>MARKER-IN-THE-PAGE";

const placement = (over = {}) => ({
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

/** A new workspace and the host object its node is given. */
async function workspace(stem) {
  outbound();
  const { slug } = await freeTenant(stem);
  const { tenant_id: tenantId } = await tenantRow(slug);
  const host = publishedHost({
    domain: DOMAIN, intake: env.PUBLISHED, store: ioFor(env).publishedPages, nowMs: Date.now,
    tenant: () => ({ slug, tenantId, host: `${slug}.work.avarok.net` }),
  });
  return { slug, host, put: (over) => host.publishPlace("/", JSON.stringify(placement(over))) };
}

/** The tenant Worker as production sets it (no stats on a plain request), with a published domain. */
const visit = (url, init) => dispatch(new Request(url, { redirect: "manual", ...init }), productionEnv({ PUBLISHED_DOMAIN: DOMAIN }));
const onW = (slug, path, init) => visit(`https://${slug}.work.avarok.net${path}`, init);
const onP = (slug, path, init) => env.PUBLISHED_SITE.fetch(`https://${slug}.${DOMAIN}${path}`, init);

describe("a published page", () => {
  it("runs on its own domain, and the workspace's host shows only a shell that frames it", async () => {
    const { slug, put } = await workspace("pub");
    await put();
    for (const path of ["/", "/index.html"]) {
      const shell = await onW(slug, path);
      const html = await shell.text();
      expect(shell.status, path).toBe(200);
      expect(html).not.toContain("MARKER-IN-THE-PAGE");
      expect(html).toContain(`<iframe src="https://${slug}.${DOMAIN}/"`);
      expect(html).toContain("<title>Stealth &quot;&amp;&lt;b&gt;</title>");
      expect(html).toContain('content="What we &lt;make&gt;"');
      expect(html).toContain("not the Citadel app");
      const page = await onP(slug, path);
      expect(await page.text()).toBe(PAGE);
      expect(page.headers.get("content-type")).toBe("text/html; charset=utf-8");
    }
    expect(await (await onP(slug, "/site.css")).text()).toBe("p{}");
    expect((await onW(slug, "/site.css")).status).toBe(426);
  });

  it("is framed with the design's sandbox and no permission, by a page that can run no script", async () => {
    const { slug, put } = await workspace("frame");
    await put();
    const shell = await onW(slug, "/");
    const html = await shell.text();
    const frame = html.match(/<iframe [^>]*>/)[0];
    expect(FRAME_SANDBOX).toBe("allow-scripts allow-same-origin allow-forms allow-popups allow-top-navigation-by-user-activation");
    expect(frame).toContain(`sandbox="${FRAME_SANDBOX}"`);
    expect(frame).not.toMatch(/\sallow=/);
    expect(html).not.toContain("<script");
    const csp = shell.headers.get("content-security-policy");
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain(`frame-src https://${slug}.${DOMAIN};`);
    expect(csp).not.toMatch(/script-src|unsafe/);
    expect(shell.headers.get("permissions-policy")).toContain("publickey-credentials-get=()");
  });

  it("tells browsers no security key, and no framer but its own workspace", async () => {
    const { slug, put } = await workspace("head");
    await put();
    for (const path of ["/", "/nothing-here"]) {
      const { headers } = await onP(slug, path);
      expect(headers.get("permissions-policy")).toBe("publickey-credentials-get=(), publickey-credentials-create=()");
      expect(headers.get("content-security-policy")).toBe(`frame-ancestors https://${slug}.work.avarok.net`);
      expect(headers.get("x-content-type-options")).toBe("nosniff");
    }
  });

  it("is replaced whole, answered 304 while unchanged, and gone from both hosts once taken down", async () => {
    const { slug, host, put } = await workspace("life");
    expect(await host.publishedRelease("/")).toEqual({ release: null });
    await put();
    expect(await host.publishedRelease("/")).toEqual({ release: "r1" });
    const etag = (await onP(slug, "/")).headers.get("etag");
    expect((await onP(slug, "/", { headers: { "if-none-match": etag } })).status).toBe(304);
    await put({ release_id: "r2", files: [{ media_type: "text/html; charset=utf-8", text: "two" }], answers: [{ address: "/", file: 0 }] });
    expect(await (await onP(slug, "/", { headers: { "if-none-match": etag } })).text()).toBe("two");
    expect((await onP(slug, "/site.css")).status).toBe(404);
    await host.publishRemove("/");
    expect(await host.publishedRelease("/")).toEqual({ release: null });
    expect((await onP(slug, "/")).status).toBe(404);
    expect((await onW(slug, "/")).status).toBe(426);
  });

  it("a page only one side knows is reported as neither", async () => {
    const { slug, host, put } = await workspace("half");
    await put();
    await env.PUBLISHED.place(slug, "/", placement({ release_id: "r9" }));
    expect((await host.publishedRelease("/")).release).toBe("r9 / r1");
  });

  it("belongs to its workspace alone", async () => {
    const [a, b] = [await workspace("a"), await workspace("b")];
    await a.put();
    expect((await onP(b.slug, "/")).status).toBe(404);
    expect((await onW(b.slug, "/")).status).toBe(426);
    expect((await onP(`x.${a.slug}`, "/")).status).toBe(404);
    expect((await env.PUBLISHED_SITE.fetch(`https://${DOMAIN}/`)).status).toBe(404);
  });

  it("changes nothing else a workspace's host answers, and a suspended workspace shows none", async () => {
    const { slug, put } = await workspace("else");
    const before = await onW(slug, "/");
    expect(before.status).toBe(426);
    await put();
    for (const path of ["/api", "/api/", "/api/v1", "/engineering/", "/engineering/index.html", "/create"]) {
      expect((await onW(slug, path)).status, path).toBe(426);
    }
    expect((await onW(slug, "/", { method: "POST" })).status).toBe(426);
    expect((await onP(slug, "/", { method: "POST" })).status).toBe(404);
    expect((await onW("nobody-has-this-one", "/")).status).toBe(426);
    const head = await onW(slug, "/", { method: "HEAD" });
    expect([head.status, await head.text()]).toEqual([200, ""]);
    await env.CONTROL_DB.prepare("UPDATE tenants SET status = 'suspended' WHERE slug = ?").bind(slug).run();
    expect((await onW(slug, "/")).status).toBe(426);
  });

  it("a custom domain sends visitors to the address its page can be framed at", async () => {
    const { slug, put } = await workspace("own");
    await put();
    await env.CONTROL_DB.prepare("UPDATE tenants SET custom_domain = ? WHERE slug = ?").bind(`${slug}.acme.test`, slug).run();
    const answer = await visit(`https://${slug}.acme.test/?a=1`);
    expect([answer.status, answer.headers.get("location")]).toEqual([307, `https://${slug}.work.avarok.net/?a=1`]);
  });

  it("nothing is published to, or read, where no domain is set; a domain without its binding is refused", async () => {
    const parts = { store: ioFor(env).publishedPages, nowMs: Date.now, tenant: () => ({ slug: "a", tenantId: "t", host: "a.b" }) };
    expect(publishedHost({ ...parts, domain: null, intake: undefined }).publishedAddresses("/")).toBeNull();
    expect(() => publishedHost({ ...parts, domain: DOMAIN, intake: undefined })).toThrow(/PUBLISHED/);
  });
});

it("a request names a node's address, or none", () => {
  expect(["/", "/index.html", "/a/", "/a/b-1/index.html"].map(pageAddress)).toEqual(["/", "/", "/a/", "/a/b-1/"]);
  for (const path of ["/a", "/A/", "//", "/a//", "/../", "/%2e/", "/x.html", "/a/xindex.html"]) expect(pageAddress(path), path).toBeNull();
});
