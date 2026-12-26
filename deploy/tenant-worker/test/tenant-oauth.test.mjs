/**
 * pq-oauth on a tenant host (control/tenant-oauth.mjs): routed before the "WebSocket only"
 * refusal, answered by the tenant's real kernel (server-wasm `oauth.rs`), rate limited per caller,
 * and the consent page served from the UI's assets. What the kernel decides is its own tests'
 * business (citadel-workspace-server-kernel external_apps); here, that requests reach it and its
 * answers come back intact.
 */
import { env, runInDurableObject, SELF } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { DISCOVERY_MAX_AGE, wellKnownResponse } from "../control/discovery.mjs";
import { config } from "../control/http.mjs";
import { OAUTH_CONSENT_PAGE, pageMeta } from "../control/ui.mjs";
import { CONSENT_ENTRY, OAuthRateLimit, oauthRoute, OAUTH_RATE_LIMIT, OAUTH_RATE_WINDOW_MS, preflight, responseOf, serveOAuth, unframeable } from "../control/tenant-oauth.mjs";
import { freeTenant } from "./helpers.mjs";

const CFG = config(env);
const at = (slug, path, init) => SELF.fetch(`https://${slug}.${CFG.controlHost}${path}`, init);

/**
 * `calls` made with the clock the limiter reads (Date.now, in the object, which shares this
 * isolate) held at `ms`. Its windows are fixed and start on the minute, so a run of requests that
 * crossed a boundary restarted the count and its last one was admitted ("expected 200 to be 429",
 * job 153867912191). Held inside one window, the count is the only thing that decides.
 */
async function atClock(ms, calls) {
  const clock = vi.spyOn(Date, "now").mockReturnValue(ms);
  try {
    return await calls();
  } finally {
    clock.mockRestore();
  }
}
/** A moment in the middle of the current window. */
const midWindow = () => Math.floor(Date.now() / OAUTH_RATE_WINDOW_MS) * OAUTH_RATE_WINDOW_MS + OAUTH_RATE_WINDOW_MS / 2;

describe("the routes", () => {
  it("are the endpoints, the discovery documents and the consent page, nothing else", () => {
    expect(oauthRoute("/.citadel/authorize")).toBe("consent");
    for (const path of ["/.citadel/oauth/token", "/.citadel/oauth/attempt", "/.well-known/citadel-oauth", "/.well-known/openid-configuration"]) {
      expect(oauthRoute(path), path).toBe("endpoint");
    }
    for (const path of ["/assets/index-abc.js", "/workspace-codec/workspace_codec_bg.wasm", "/wasm/agent_bg.wasm", "/fonts/inter.woff2"]) {
      expect(oauthRoute(path), path).toBe("consent-asset");
    }
    expect(oauthRoute("/api/admission/acme")).toBe("admission");
    expect(oauthRoute("/api/admission")).toBe("admission");
    for (const path of ["/", "/.citadel", "/.citadel/oauth", "/.well-known/citadel", "/.citadel/authorize/x", "/index.html", "/api/x", "/assets"]) {
      expect(oauthRoute(path), path).toBeNull();
    }
  });

  it("serve the consent entry by the path the assets layer answers, not its .html redirect", () => {
    expect(CONSENT_ENTRY).toBe(OAUTH_CONSENT_PAGE);
    expect(CONSENT_ENTRY.endsWith(".html")).toBe(false);
  });

  it("tell the consent page which site's drop box the approving app reads", () => {
    expect(pageMeta(CFG.ui)["citadel-pairing-origin"]).toBe(CFG.publicOrigin);
  });

  it("let an outside app's page read the key document", () => {
    expect(wellKnownResponse("{}").headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("the rate limit", () => {
  it("admits a caller's first requests in a window, refuses the next, and opens again in the next window", () => {
    const limit = new OAuthRateLimit(3, 1000);
    expect([1, 2, 3, 4].map(() => limit.admits("a", 10))).toEqual([true, true, true, false]);
    expect(limit.admits("b", 10)).toBe(true);
    expect(limit.admits("a", 1010)).toBe(true);
  });

  it("has no default", () => {
    for (const [l, w] of [[0, 1000], [3, 0], [1.5, 1000], [undefined, 1000]]) expect(() => new OAuthRateLimit(l, w)).toThrow();
  });
});

describe("the answers", () => {
  it("carry the kernel's status, body and CORS decision, and are never cached", async () => {
    const r = responseOf(JSON.stringify({ status: 401, body: '{"error":"invalid_token"}', allow_origin: "https://app.example" }));
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({ error: "invalid_token" });
    expect(r.headers.get("access-control-allow-origin")).toBe("https://app.example");
    expect(r.headers.get("cache-control")).toBe("no-store");
    const none = responseOf(JSON.stringify({ status: 200, body: "{}", allow_origin: null }));
    expect(none.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answer a preflight for the methods and headers the endpoints take", () => {
    const r = preflight(new Request("https://x.example/.citadel/oauth/userinfo", { method: "OPTIONS", headers: { origin: "https://app.example" } }));
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
  });
});

describe("the consent page", () => {
  const open = { reachable: async () => ({ refusal: null }), consent: async () => new Response("page", { headers: { "content-type": "text/html" } }) };
  const ask = (method) =>
    serveOAuth(null, "acme", new Request("https://acme.example/.citadel/oauth/authorize?attempt=cwa_x", { method }), "/.citadel/oauth/authorize", "consent", open);

  it("is never framed by another site", async () => {
    const r = await ask("GET");
    expect(await r.text()).toBe("page");
    expect(r.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
    expect(r.headers.get("x-frame-options")).toBe("DENY");
    expect(r.headers.get("content-type")).toBe("text/html");
  });

  it("keeps the page's own policy whole", () => {
    const strict = "default-src 'self'; script-src 'self'; frame-src https://challenges.cloudflare.com";
    const csp = (h) => unframeable(new Response("p", { headers: h })).headers.get("content-security-policy");
    expect(csp({ "content-security-policy": strict })).toBe(`${strict}; frame-ancestors 'none'`);
    const framed = `${strict}; frame-ancestors 'none'`;
    expect(csp({ "content-security-policy": framed })).toBe(framed);
    expect(csp({ "content-security-policy": `frame-ancestors 'self'; ${strict}` })).toBe(framed);
    expect(csp({})).toBe("frame-ancestors 'none'");
  });

  it("loads its own files from its host, and only by GET", async () => {
    const asset = (method) =>
      serveOAuth(null, "acme", new Request("https://acme.example/assets/x.js", { method }), "/assets/x.js", "consent-asset", open);
    expect(await (await asset("GET")).text()).toBe("page");
    expect((await asset("POST")).status).toBe(405);
  });

  it("is only ever fetched", async () => {
    expect((await ask("POST")).status).toBe(405);
  });
});

describe("on a tenant's host", () => {
  it("serves discovery from the tenant's kernel, naming its host and no classical algorithm", async () => {
    const { slug } = await freeTenant("oa");
    const r = await at(slug, "/.well-known/citadel-oauth");
    expect(r.status).toBe(200);
    const doc = await r.json();
    expect(doc.issuer).toBe(`${slug}.${CFG.controlHost}`);
    expect(doc.id_token_signing_alg_values_supported).toEqual(["ML-DSA-65"]);
    expect(doc.token_endpoint).toBe(`https://${slug}.${CFG.controlHost}/.citadel/oauth/token`);
  });

  it("passes a refusal through: an attempt for an app nobody registered", async () => {
    const { slug } = await freeTenant("oa");
    const query = "client_id=cwa_AAAAAAAAAAAAAAAAAAAAAA&grants=profile&code_challenge=AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8&code_challenge_method=SHA3-256&state=state-state-state-1&nonce=nonce-nonce-nonce-1&response_mode=web_message&origin=https%3A%2F%2Fapp.example";
    const r = await at(slug, "/.citadel/oauth/attempt", { method: "POST", body: query });
    expect(r.status).toBe(400);
    expect((await r.json()).error).toBe("unknown_client");
  });

  it("limits one caller's rate", async () => {
    const { slug } = await freeTenant("oa");
    const headers = { "cf-connecting-ip": "203.0.113.9" };
    await atClock(midWindow(), async () => {
      let last = null;
      for (let i = 0; i <= OAUTH_RATE_LIMIT; i += 1) last = await at(slug, "/.well-known/citadel-oauth", { headers });
      expect(last.status).toBe(429);
      expect((await last.json()).error).toBe("rate_limited");
      expect((await at(slug, "/.well-known/citadel-oauth", { headers: { "cf-connecting-ip": "203.0.113.10" } })).status).toBe(200);
    });
  });

  it("tells the consent page whether this workspace asks for a check, as the control host does", async () => {
    const { slug, object } = await freeTenant("oa");
    const off = await at(slug, `/api/admission/${slug}`);
    expect(off.status).toBe(200);
    expect(off.headers.get("cache-control")).toBe(`public, max-age=${DISCOVERY_MAX_AGE}`);
    expect(await off.json()).toEqual({ turnstile: { required: false, siteKey: env.TURNSTILE_SITE_KEY, identity: slug } });
    await runInDurableObject(object, (instance) => instance.signIn.settings.set({ require_turnstile_sign_in: true }));
    expect(await (await at(slug, `/api/admission/${slug}`)).json()).toEqual({ turnstile: { required: true, siteKey: env.TURNSTILE_SITE_KEY, identity: slug } });
    expect((await at(slug, `/api/admission/${slug}`, { method: "POST" })).status).toBe(405);
    // A custom domain's page knows no slug: the bare path answers for this host's workspace.
    expect(await (await at(slug, "/api/admission")).json()).toEqual({ turnstile: { required: true, siteKey: env.TURNSTILE_SITE_KEY, identity: slug } });
  });

  it("answers for its own workspace only, and within the caller's rate", async () => {
    const { slug } = await freeTenant("oa");
    const { slug: other } = await freeTenant("oa");
    expect((await at(slug, `/api/admission/${other}`)).status).toBe(404);
    const headers = { "cf-connecting-ip": "203.0.113.21" };
    await atClock(midWindow(), async () => {
      let last = null;
      for (let i = 0; i <= OAUTH_RATE_LIMIT; i += 1) last = await at(slug, `/api/admission/${slug}`, { headers });
      expect(last.status).toBe(429);
    });
  });

  it("is refused for an unknown workspace", async () => {
    expect((await at("nosuchtenant", "/.well-known/citadel-oauth")).status).toBe(404);
  });
});
