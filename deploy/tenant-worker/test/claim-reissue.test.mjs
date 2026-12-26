/**
 * A new claim code for the browser that created the workspace (control/claim-reissue.mjs), through
 * the real Worker, D1, tenant object and kernel. A claim itself needs a Citadel client, so here
 * `claimed` answers for the kernel where a test needs an owner; the kernel's own half (a claim and
 * a re-issue racing) is claim_code_tests.rs, and claim-reissue-e2e.mjs claims for real.
 */
import { env, runInDurableObject } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { MAX_REISSUES_PER_WORKSPACE, MAX_REQUESTS_PER_ADDRESS, REISSUE_WINDOW_SECONDS, reissueClaim } from "../control/claim-reissue.mjs";
import { ioFor } from "../control/dispatch.mjs";
import { config } from "../control/http.mjs";
import { createBody, deliver, freshSlug, get, item, outbound, post, sha256Hex, subscriptionEvent, tenantObject, tenantRow } from "./helpers.mjs";

const CODE = /^[0-9a-f]{64}$/;
let address = 0;
/** Each test asks from an address of its own: the suite shares one D1, and so one hour's counts. */
const freshAddress = () => `198.51.100.${(address += 1)}`;

async function created(extra = {}) {
  const slug = freshSlug("cr");
  outbound();
  const r = await post("/api/tenants", createBody(slug, extra));
  expect(r.status).toBe(201);
  return { slug, body: await r.json(), ip: freshAddress() };
}

const ask = (t, secret = t.body.reissue_secret) => post(`/api/tenants/${t.slug}/claim-code`, { reissue_secret: secret }, { "cf-connecting-ip": t.ip });
const portalStatus = async (slug, code) => (await (await post(`/api/tenants/${slug}/portal`, { claim_code: code })).json()).error;
/** What the kernel holds, asked directly: the hash of the one code that would claim. */
const kernelCode = (slug) => runInDurableObject(tenantObject(slug), async (o) => (await o.claimState()).password_sha256);
const setRow = (slug, column, value) => env.CONTROL_DB.prepare(`UPDATE tenants SET ${column} = ? WHERE slug = ?`).bind(value, slug).run();

/** The one place `code` must be valid, and `old` nowhere. */
async function holdsOnly(slug, code, old) {
  expect(await kernelCode(slug)).toBe(await sha256Hex(code));
  expect((await tenantRow(slug)).claim_hash).toBe(await sha256Hex(code));
  expect(await portalStatus(slug, old)).toBe("not-owner");
  expect(await portalStatus(slug, code)).not.toBe("not-owner");
}

/** From now on this object's kernel says the workspace has an owner, whose code is `code`. */
const claimed = (slug, code) =>
  runInDurableObject(tenantObject(slug), async (o) => {
    const node = await o.telemetry.ready();
    const answer = JSON.stringify({ state: "claimed", password_sha256: await sha256Hex(code) });
    o.claimCode.io = { ...o.claimCode.io, ready: async () => ({ claim_state: async () => answer, replace_claim_code: async () => answer }) };
    return node !== null;
  });

describe("a new claim code", () => {
  it("goes to the holder of the creation's secret, and the old code stops working everywhere", async () => {
    const t = await created();
    expect(t.body.reissue_secret).toMatch(CODE);
    expect(t.body.reissue_secret).not.toBe(t.body.claim_code);
    const row = await tenantRow(t.slug);
    expect(row.reissue_hash).toBe(await sha256Hex(t.body.reissue_secret));
    expect(Object.values(row)).not.toContain(t.body.reissue_secret);

    const r = await ask(t);
    expect(r.status).toBe(200);
    const answer = await r.json();
    expect(answer).toEqual({ claim_code: expect.stringMatching(CODE), workspace_host: `${t.slug}.work.avarok.net`, reissue_until: row.created_at + REISSUE_WINDOW_SECONDS });
    expect(answer.reissue_until).toBe(t.body.reissue_until);
    await holdsOnly(t.slug, answer.claim_code, t.body.claim_code);
  });

  it("survives the object's restart: the node is configured with the new code, not rotated back", async () => {
    const t = await created();
    const { claim_code } = await (await ask(t)).json();
    await runInDurableObject(tenantObject(t.slug), async (o) => {
      await o.provisioning.load();
      expect(o.provisioning.kernelConfig()).toContain(`workspace_master_password = "${claim_code}"`);
    });
  });

  it("is refused the same way for a wrong secret, the claim code, no secret and no workspace", async () => {
    const t = await created();
    const none = { slug: "nobody-made-this", body: {}, ip: t.ip };
    const answers = [];
    for (const [who, secret] of [[t, "0".repeat(64)], [t, t.body.claim_code], [t, 7], [none, t.body.reissue_secret]]) {
      const r = await ask(who, secret);
      answers.push([r.status, await r.text()]);
    }
    expect(new Set(answers.map(String)).size).toBe(1);
    expect(answers[0][0]).toBe(403);
    expect(await kernelCode(t.slug)).toBe(await sha256Hex(t.body.claim_code));
  });

  it("is refused to a workspace created before re-issue existed", async () => {
    const t = await created();
    await setRow(t.slug, "reissue_hash", null);
    expect((await ask(t)).status).toBe(403);
  });

  it("stops at 24 hours by the server's clock", async () => {
    const t = await created();
    const now = Math.floor(Date.now() / 1000);
    await setRow(t.slug, "claim_issued_at", now - REISSUE_WINDOW_SECONDS + 30);
    expect((await ask(t)).status).toBe(200);
    await setRow(t.slug, "claim_issued_at", now - REISSUE_WINDOW_SECONDS);
    const before = await kernelCode(t.slug);
    const r = await ask(t);
    expect([r.status, (await r.json()).error]).toEqual([410, "reissue-expired"]);
    expect(await kernelCode(t.slug)).toBe(before);
  });

  it("is refused once someone owns the workspace, whose code stays valid", async () => {
    const t = await created();
    await claimed(t.slug, t.body.claim_code);
    const r = await ask(t);
    expect([r.status, (await r.json()).error]).toEqual([409, "already-claimed"]);
    // The registry was never told to shut the owner's code out, not even for a moment.
    expect(await tenantRow(t.slug)).toMatchObject({ claim_hash: await sha256Hex(t.body.claim_code), reissue_attempt: 0 });
  });

  it("the object refuses an attempt that a later one overtook", async () => {
    const t = await created();
    const [first, second] = ["1".repeat(64), "2".repeat(64)];
    expect((await tenantObject(t.slug).replaceClaimCode({ attempt: 2, code: second })).state).toBe("unclaimed");
    expect(await tenantObject(t.slug).replaceClaimCode({ attempt: 1, code: first })).toEqual({ state: "superseded" });
    expect(await kernelCode(t.slug)).toBe(await sha256Hex(second));
  });

  it("two at once: one code is valid afterwards, and only an answer that gave it out succeeded", async () => {
    const t = await created();
    const answers = await Promise.all([ask(t), ask(t), ask(t)]);
    const held = await kernelCode(t.slug);
    expect((await tenantRow(t.slug)).claim_hash).toBe(held);
    const given = [];
    for (const r of answers) if (r.status === 200) given.push(await sha256Hex((await r.json()).claim_code)); else expect(r.status).toBe(409);
    expect(given.filter((hash) => hash === held)).toHaveLength(1);
  });

  it("is limited per workspace and per address", async () => {
    const t = await created();
    for (let i = 0; i < MAX_REISSUES_PER_WORKSPACE; i++) expect((await ask(t)).status).toBe(200);
    expect((await ask(t)).status).toBe(429);
    const guesser = { ...(await created()), ip: freshAddress() };
    for (let i = 0; i < MAX_REQUESTS_PER_ADDRESS; i++) expect((await ask(guesser, "0".repeat(64))).status).toBe(403);
    expect((await ask(guesser)).status).toBe(429);
    // The guessing used up the guesser's own allowance, not the workspace's.
    expect((await ask({ ...guesser, ip: freshAddress() })).status).toBe(200);
  });
});

describe("a paid workspace", () => {
  async function paid() {
    const t = await created({ tier: "team", interval: "month", seats: 2 });
    expect(t.body.reissue_until).toBeUndefined();
    const row = await tenantRow(t.slug);
    await setRow(t.slug, "created_at", row.created_at - 3 * REISSUE_WINDOW_SECONDS);
    outbound();
    await deliver(subscriptionEvent("customer.subscription.created", row, { id: `evt_${crypto.randomUUID()}`, created: row.created_at, items: [item("citadel-team-month", 2)] }));
    expect((await tenantRow(t.slug)).status).toBe("active");
    return { ...t, session: new URL(t.body.checkout_url).pathname.split("/").pop() };
  }

  it("counts the 24 hours from when its code was first shown, however long the payment took", async () => {
    const t = await paid();
    expect((await tenantRow(t.slug)).claim_issued_at).toBeNull();
    const shown = await (await get(`/api/tenants/${t.slug}/status?session_id=${t.session}`)).json();
    expect(shown.claim_code).toMatch(CODE);
    expect(shown.reissue_until - REISSUE_WINDOW_SECONDS).toBeGreaterThan(Date.now() / 1000 - 60);
    expect((await ask(t)).status).toBe(200);
  });

  it("whose code was never shown can still be given one, which is then the first and only code", async () => {
    const t = await paid();
    const r = await ask(t);
    expect(r.status).toBe(200);
    expect((await tenantRow(t.slug)).claim_issued_at).not.toBeNull();
    const status = await (await get(`/api/tenants/${t.slug}/status?session_id=${t.session}`)).json();
    expect(status.claim_code).toBeUndefined();
  });

  it("is refused while its payment is pending", async () => {
    const t = await created({ tier: "team", interval: "month", seats: 2 });
    expect((await ask(t)).status).toBe(403);
  });
});

describe("stopped part-way", () => {
  const cfg = () => config(env);
  const crash = () => { throw new Error("stopped here"); };
  /** Asks with `io` changed, expecting the interruption, and that no code was given out. */
  async function interrupted(t, change) {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await reissueClaim(change(ioFor(env)), cfg(), t.slug, { reissue_secret: t.body.reissue_secret }, t.ip);
    expect([r.status, (await r.json()).error]).toEqual([502, "reissue-interrupted"]);
  }
  const withObject = (o) => (io) => ({ ...io, tenant: (slug) => ({ claimState: () => io.tenant(slug).claimState(), replaceClaimCode: (q) => io.tenant(slug).replaceClaimCode(q), ...o(io, slug) }) });
  /** Stops the object itself, inside its own replacement; undone afterwards. */
  const inObject = async (t, patch) => {
    await runInDurableObject(tenantObject(t.slug), async (o) => { await o.claimState(); patch(o); });
    await interrupted(t, (io) => io);
    await runInDurableObject(tenantObject(t.slug), async (o) => {
      delete o.provisioning.holdClaimCode;
      delete o.provisioning.settleClaimCode;
      delete o.claimCode.io.ready;
      o.claimCode.io = { ...o.claimCode.io, ready: () => o.telemetry.ready() };
      await o.provisioning.load();
    });
  };
  const node = (o, change) => { const ready = o.claimCode.io.ready; o.claimCode.io = { ...o.claimCode.io, ready: async () => { const n = await ready(); return { claim_state: () => n.claim_state(), replace_claim_code: (c) => n.replace_claim_code(c), ...change(n) }; } }; };

  const STOPS = {
    "after the registry shut the old code out": (t) => interrupted(t, withObject(() => ({ replaceClaimCode: crash }))),
    "in the object, before it recorded the new code": (t) => inObject(t, (o) => { o.provisioning.holdClaimCode = crash; }),
    "in the object, before the kernel replaced it": (t) => inObject(t, (o) => node(o, () => ({ replace_claim_code: crash }))),
    "in the object, after the kernel replaced it": (t) => inObject(t, (o) => node(o, (n) => ({ replace_claim_code: async (c) => { await n.replace_claim_code(c); crash(); } }))),
    "after the object replaced it": (t) => interrupted(t, withObject((io, slug) => ({ replaceClaimCode: async (q) => { await io.tenant(slug).replaceClaimCode(q); crash(); } }))),
    "before the registry learned the new code": (t) => interrupted(t, (io) => { io.claimReissue.finish = crash; return io; }),
  };
  for (const [where, stop] of Object.entries(STOPS)) {
    it(`${where}: the portal is shut, and asking again finishes it`, async () => {
      const t = await created();
      await stop(t);
      expect(await portalStatus(t.slug, t.body.claim_code)).toBe("not-owner");
      const r = await ask(t);
      expect(r.status).toBe(200);
      await holdsOnly(t.slug, (await r.json()).claim_code, t.body.claim_code);
    });
  }

  it("with the new code still pending, a restarted node is given no password to rotate back to", async () => {
    const t = await created();
    await runInDurableObject(tenantObject(t.slug), async (o) => {
      await o.claimState();
      await o.provisioning.holdClaimCode(1, "f".repeat(64));
      await o.provisioning.load();
      expect(o.provisioning.kernelConfig()).toContain('workspace_master_password = ""');
    });
  });

  it("then claimed with the code the kernel still held: the owner's code opens the portal again", async () => {
    const t = await created();
    await STOPS["after the registry shut the old code out"](t);
    await claimed(t.slug, t.body.claim_code);
    expect((await ask(t)).status).toBe(409);
    expect(await portalStatus(t.slug, t.body.claim_code)).not.toBe("not-owner");
  });
});
