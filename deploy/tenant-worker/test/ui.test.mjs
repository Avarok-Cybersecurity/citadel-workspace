/**
 * The UI on the control host, under the production configuration: what nginx
 * (docker/ui/nginx.conf.template) sent, per kind of file, plus Turnstile in the CSP and the
 * meta tags that switch the hosted flow on. The files are test/fixture-ui (vitest.config.mjs).
 */
import { describe, expect, it } from "vitest";
import { dispatch } from "../control/dispatch.mjs";
import WT_FALLBACK_PORTS from "../../../citadel-workspace-internal-service/wt-fallback-ports.json" with { type: "json" };
import { contentSecurityPolicy, isAppRoute, webAnalyticsBeacon, OAUTH_CONSENT_PAGE, TENANT_WORKSPACE_SOCKETS } from "../control/ui.mjs";
import { SIGN_IN_CLIENTS } from "../control/sign-in-clients.mjs";
import { productionEnv } from "./helpers.mjs";

const AGENT = "https://127.0.0.1:12345";
const FALLBACKS = WT_FALLBACK_PORTS.map((port) => `https://127.0.0.1:${port}`);
// BRIDGE: the old wss address, allowed until the bridge ends (wrangler.toml LOOPBACK_BRIDGE_ORIGIN).
const BRIDGE = "wss://local.avarok.net:12345";
const UI_SITE = productionEnv().PUBLIC_ORIGIN;
// A stand-in site token: the real one is a Worker secret, set at deploy (wrangler secret put).
const ANALYTICS_TOKEN = "0123456789abcdef0123456789abcdef";
const at = (path, init) => dispatch(new Request(`https://work.avarok.net${path}`, init), productionEnv({ WEB_ANALYTICS_TOKEN: ANALYTICS_TOKEN }));

function expectSecurityHeaders(r) {
  expect(r.headers.get("content-security-policy")).toBe(contentSecurityPolicy(AGENT, BRIDGE, UI_SITE));
  expect(r.headers.get("strict-transport-security")).toBe("max-age=31536000; includeSubDomains");
  expect(r.headers.get("x-frame-options")).toBe("DENY");
  expect(r.headers.get("x-content-type-options")).toBe("nosniff");
  expect(r.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  expect(r.headers.get("permissions-policy")).toBe("geolocation=(), microphone=(self), camera=(self), display-capture=(self)");
}

const meta = (html, name) => new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(html)?.[1];

describe("the CSP", () => {
  it("is nginx's, with Turnstile allowed, and sockets only to the agent and to hosted workspaces", () => {
    const csp = contentSecurityPolicy(AGENT, BRIDGE, UI_SITE);
    expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' https://challenges.cloudflare.com https://static.cloudflareinsights.com;");
    expect(csp).toContain("frame-src https://challenges.cloudflare.com;");
    expect(csp.split("; ").find((d) => d.startsWith("connect-src ")).split(" ").slice(1)).toEqual(["'self'", UI_SITE, AGENT, ...FALLBACKS, BRIDGE, "wss://*.work.avarok.net", "https://cloudflareinsights.com"]);
    expect(TENANT_WORKSPACE_SOCKETS).toBe("wss://*.work.avarok.net"); // the in-page agent's dial (workspace-address.ts TENANT_HOST)
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/(^|\s)(wss?:|\*)(\s|;|$)|wss?:\/\/\*(?!\.work\.avarok\.net[\s;])/); // no bare scheme, no other wildcard
    // The visitor's own agent over WebTransport (connect-src governs it), never another host; no plain ws at all.
    // Its configured port and exactly the UDP ports it falls back to (the agent's own list); no wildcard.
    expect(csp.match(/\bhttps:\/\/127\.[^\s;]+/g)).toEqual([AGENT, ...FALLBACKS]);
    expect(csp).not.toContain("127.0.0.1:*");
    expect(csp).not.toMatch(/\bws:\/\//);
  });

  it("names an agent on a fallback port once, and no agent origin at all without one", () => {
    const connect = (agent) => contentSecurityPolicy(agent, "", "").split("; ").find((d) => d.startsWith("connect-src ")).split(" ");
    expect(connect(FALLBACKS[0]).filter((s) => s.startsWith("https://127."))).toEqual(FALLBACKS);
    expect(connect("").some((s) => s.includes("127.0.0.1"))).toBe(false);
  });

  it("lets /sign-in POST its code to every allowlisted return, and to nowhere else", () => {
    const formAction = contentSecurityPolicy(AGENT, BRIDGE, UI_SITE).split("; ").find((d) => d.startsWith("form-action "));
    const returns = Object.values(SIGN_IN_CLIENTS.clients).flatMap((c) => c.returns.map((r) => new URL(r).origin));
    expect(formAction.split(" ").slice(1).sort()).toEqual([...new Set(["'self'", ...returns])].sort());
    expect(formAction).toContain("https://synchronized.work");
  });
});

describe("Web Analytics", () => {
  it("the page carries the beacon itself, so a page the service worker serves from cache counts too", async () => {
    const html = await (await at("/")).text();
    expect(html).toContain(webAnalyticsBeacon(ANALYTICS_TOKEN));
    expect(html.match(/cloudflareinsights/g)).toHaveLength(1);
  });

  it("without the secret there is no beacon and the page may be transformed as before", async () => {
    const r = await dispatch(new Request("https://work.avarok.net/"), productionEnv());
    expect(r.headers.get("cache-control")).toBe("public, no-cache");
    expect(await r.text()).not.toContain("cloudflareinsights");
  });

  it("a malformed token is refused, not written into the page", async () => {
    await expect(dispatch(new Request("https://work.avarok.net/"), productionEnv({ WEB_ANALYTICS_TOKEN: "x' onload='alert(1)" })))
      .rejects.toThrow(/WEB_ANALYTICS_TOKEN/);
  });
});

describe("the SPA shell", () => {
  for (const path of ["/", "/create", "/create/done", "/groups/abc", "/legal/terms/", "/index.html"]) {
    it(`${path} is index.html with the meta tags filled in and the headers nginx sent`, async () => {
      const r = await at(path);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toMatch(/^text\/html/);
      expect(r.headers.get("cache-control")).toBe("public, no-cache, no-transform");
      expectSecurityHeaders(r);
      const html = await r.text();
      expect(html).toContain("<title>Fixture shell</title>");
      expect(meta(html, "citadel-control-plane")).toBe("/api");
      expect(meta(html, "citadel-loopback-agent")).toBe(AGENT);
      expect(meta(html, "citadel-loopback-bridge")).toBe(BRIDGE);
      expect(meta(html, "citadel-default-server")).toBe("");
    });
  }
});

describe("a path no route renders", () => {
  for (const path of ["/some/deep/route", "/llms-full.txt", "/.well-known/security.txt", "/groups", "/create/done/x"]) {
    it(`${path} is a 404 that still carries the shell, so the app shows its not-found page`, async () => {
      const r = await at(path);
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).toMatch(/^text\/html/);
      expectSecurityHeaders(r);
      const html = await r.text();
      expect(html).toContain("<title>Fixture shell</title>");
      expect(meta(html, "citadel-control-plane")).toBe("/api");
    });
  }

  it("is not the consent pop-up's own entry, which is a page (pq-oauth)", async () => {
    const r = await at(OAUTH_CONSENT_PAGE);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    expectSecurityHeaders(r);
  });

  it("is told apart from every route the app mounts", () => {
    for (const path of ["/", "/connect", "/create/", "/legal/dpa", "/agent", "/sign-in", "/workspace", "/messages", "/directory", "/groups/g-1"]) {
      expect([path, isAppRoute(path)]).toEqual([path, true]);
    }
    for (const path of ["/legal", "/legal/a/b", "/groups/", "/workspaces", "/office/abc"]) {
      expect([path, isAppRoute(path)]).toEqual([path, false]);
    }
  });
});

describe("the landing page's Markdown version", () => {
  const MARKDOWN = "# Fixture landing";
  const origin = productionEnv().PUBLIC_ORIGIN;
  const CANONICAL = `<${origin}/>; rel="canonical"`;

  it("is what / answers to a reader that asks for Markdown, keyed on Accept", async () => {
    const r = await at("/", { headers: { accept: "text/markdown, text/html;q=0.5" } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(r.headers.get("vary")).toBe("Accept");
    expect(r.headers.get("link")).toBe(CANONICAL);
    expectSecurityHeaders(r);
    expect(await r.text()).toContain(MARKDOWN);
  });

  it("is named by the page itself, which a browser still gets", async () => {
    const r = await at("/", { headers: { accept: "text/html,application/xhtml+xml,*/*;q=0.8" } });
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    expect(r.headers.get("vary")).toBe("Accept");
    expect(r.headers.get("link")).toBe(`${CANONICAL}, <${origin}/index.md>; rel="alternate"; type="text/markdown"`);
    expect(await r.text()).toContain("<title>Fixture shell</title>");
  });

  it("is served at /index.md, pointing back at the page", async () => {
    const r = await at("/index.md");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(r.headers.get("link")).toBe(CANONICAL);
    expect(await r.text()).toContain(MARKDOWN);
  });

  // No cloaking: what a crawler gets is what a person gets, for the same request headers.
  it("depends on Accept alone, never on who is asking", async () => {
    for (const accept of ["text/html", "text/markdown"]) {
      const bodies = [];
      for (const ua of ["Mozilla/5.0 (Macintosh) Chrome/131", "Googlebot/2.1", "OAI-SearchBot/1.0", "Claude-SearchBot/1.0"]) {
        bodies.push(await (await at("/", { headers: { accept, "user-agent": ua } })).text());
      }
      expect(new Set(bodies).size).toBe(1);
    }
  });
});

describe("a link meant for one route", () => {
  const HERO = 'href="/backgrounds/landing-hero.webp"';
  const navigate = { headers: { "sec-fetch-mode": "navigate" } };
  it("the landing hero's preload reaches /, the page that shows the hero", async () => {
    expect(await (await at("/", navigate)).text()).toContain(HERO);
  });

  // The service worker precaches "/" (a fetch, not a navigation) and serves that copy for every route.
  it("the copy of / the service worker stores, and shows on every route, does not carry it", async () => {
    const html = await (await at("/", { headers: { "sec-fetch-mode": "same-origin" } })).text();
    expect(html).toContain('name="citadel-control-plane"');
    expect(html).not.toContain(HERO);
  });

  // A crawler or an HTTP client sends no Sec-Fetch-Mode at all: it is asking for the document at
  // that path, so it gets what a person navigating there gets, the landing content included.
  it("a client that sends no Sec-Fetch-Mode gets the same / as a person navigating there", async () => {
    const person = await (await at("/", navigate)).text();
    expect(person).toContain(HERO);
    for (const ua of ["Googlebot/2.1", "GPTBot/1.0", "ClaudeBot/1.0", "curl/8.7.1"]) {
      expect(await (await at("/", { headers: { "user-agent": ua } })).text()).toBe(person);
    }
  });

  for (const path of ["/workspace", "/index.html", "/create"]) {
    it(`${path} does not download an image it never shows`, async () => {
      const html = await (await at(path, navigate)).text();
      expect(html).toContain('name="citadel-control-plane"');
      expect(html).not.toContain(HERO);
    });
  }
});

describe("files", () => {
  it("a hashed bundle is immutable for a year", async () => {
    const r = await at("/assets/index-f1x7ur3a.js");
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(r.headers.get("content-type")).toMatch(/javascript/);
    expectSecurityHeaders(r);
    expect(await r.text()).toContain("hashed bundle");
  });
  it("a missing bundle or binary is 404, not the shell cached as immutable", async () => {
    for (const path of ["/assets/index-deadbeef.js", "/wasm/missing_bg.wasm"]) {
      const r = await at(path);
      expect(r.status).toBe(404);
      expect(r.headers.get("content-type")).not.toMatch(/html/);
      expect(r.headers.get("cache-control")).toBe("no-store");
      expectSecurityHeaders(r);
    }
  });
  it("the wasm binary revalidates and is application/wasm", async () => {
    const r = await at("/wasm/fixture_bg.wasm");
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("application/wasm");
    expect(r.headers.get("cache-control")).toBe("public, no-cache");
    expectSecurityHeaders(r);
  });
  it("the service worker is never cached and the manifest has its real type", async () => {
    const sw = await at("/sw.js");
    expect(sw.headers.get("cache-control")).toBe("no-cache, no-store, must-revalidate");
    expectSecurityHeaders(sw);
    const manifest = await at("/manifest.webmanifest");
    expect(manifest.headers.get("content-type")).toBe("application/manifest+json");
    expect(manifest.headers.get("cache-control")).toBe("public, max-age=3600");
    expectSecurityHeaders(manifest);
  });
});

describe("what the site does not swallow", () => {
  it("/api/* is still the control plane", async () => {
    const r = await at("/api/no-such-route");
    expect(r.status).toBe(404);
    expect((await r.json()).error).toBe("not-found");
  });
  it("a tenant host is never answered with the site", async () => {
    const r = await dispatch(new Request("https://acme.work.avarok.net/index.html"), productionEnv());
    expect(r.status).toBe(426);
  });
});

describe("the public legal pages", () => {
  const PAGES = ["terms", "customer-terms", "privacy", "dpa", "subprocessors"];
  it.each(PAGES)("/legal/%s reaches the SPA shell, signed out, with the security headers", async (page) => {
    // Any route but "/", which alone keeps the landing hero's preload.
    const shell = await (await at("/workspace")).text();
    const r = await at(`/legal/${page}`);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toContain("text/html");
    expect(await r.text()).toBe(shell);
    expectSecurityHeaders(r);
  });
  it("is told apart from a missing hashed bundle, which stays a 404 (so the check can fail)", async () => {
    expect((await at("/assets/legal-missing.js")).status).toBe(404);
  });
});
