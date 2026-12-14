/**
 * POST /api/bug-reports against the real Worker and its local D1: what is stored, and each refusal
 * the client turns into a sentence (citadel-workspaces/src/lib/bug-report/send.ts).
 */
import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ioFor } from "../control/dispatch.mjs";
import { receiveBugReport, REPORTS_PER_HOUR, REPORTS_PER_HOUR_EVERYONE } from "../control/bug-reports.mjs";
import { hourOf, RETENTION_MS } from "../control/bug-report-store.mjs";
import { config } from "../control/http.mjs";
import { ORIGIN } from "./helpers.mjs";

let n = 0;
const freshIp = () => `198.51.100.${(n++ % 250) + 1}-${Date.now()}`;

const report = (overrides = {}) => ({
  format: 1, surface: "apps.NotListed", note: "it broke", contact: null,
  context: [
    { key: "build", label: "App version", value: "seq 9", removable: false },
    { key: "tenant", label: "Workspace server", value: "acme.work.avarok.net", removable: false },
  ],
  console: [{ at: 1, source: "ConsoleError", message: "fetch failed <url>", stack: null, repeats: 2 }],
  crumbs: [{ at: 1, dir: "sent", kind: "Telemetry.GetMyConsent" }],
  trail: [{ at: 1, kind: "taken", surface: "apps.NotListed", route: "report-bug" }],
  ...overrides,
});

const send = (body, ip = freshIp(), origin = ORIGIN) =>
  SELF.fetch(`${ORIGIN}/api/bug-reports`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", "cf-connecting-ip": ip },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("POST /api/bug-reports", () => {
  it("stores a well-formed report for 90 days under a random id, with the tenant resolved from its server", async () => {
    const response = await send(report());
    expect(response.status).toBe(201);
    const { id } = await response.json();
    expect(id).toMatch(/^br_[0-9a-f]{24}$/u);
    const row = await ioFor(env).bugReports.get(id, Date.now());
    expect(row.tenant).toBe("acme");
    expect(row.contact).toBeNull();
    expect(JSON.parse(row.body).note).toBe("it broke");
    const stored = await env.CONTROL_DB.prepare("SELECT received_at_ms, expires_at_ms FROM bug_reports WHERE id = ?").bind(id).first();
    expect(stored.expires_at_ms - stored.received_at_ms).toBe(RETENTION_MS);
  });

  it("records the contact only when the report carries one", async () => {
    const { id } = await (await send(report({ contact: "alice@acme.work.avarok.net" }))).json();
    expect((await ioFor(env).bugReports.get(id, Date.now())).contact).toBe("alice@acme.work.avarok.net");
  });

  it("stores a report's connection trace, and refuses one that carries text", async () => {
    const connection = [{ at: 1, window: "a1b2c3d4", kind: "socket-down", detail: "1006" }];
    const { id } = await (await send(report({ connection }))).json();
    expect(JSON.parse((await ioFor(env).bugReports.get(id, Date.now())).body).connection).toEqual(connection);
    expect(await send(report({ connection: [{ ...connection[0], detail: "closed by bob@acme" }] }))).toHaveProperty("status", 400);
  });

  it("422 when a field still carries a shape that must not be stored, and nothing is stored", async () => {
    const before = (await env.CONTROL_DB.prepare("SELECT count(*) AS c FROM bug_reports").first()).c;
    const leaky = report({ console: [{ at: 1, source: "ConsoleError", message: "GET https://x.example/?t=1", stack: null, repeats: 1 }] });
    const response = await send(leaky);
    expect(response.status).toBe(422);
    expect((await response.json()).detail).toBe("console[0] looks like a url");
    expect(await send(report({ note: "my key is AAAAB3NzaC1yc2EAAAADAQABAAABAQ" }))).toHaveProperty("status", 422);
    expect((await env.CONTROL_DB.prepare("SELECT count(*) AS c FROM bug_reports").first()).c).toBe(before);
  });

  it("takes a plain sentence of twelve words, and still refuses twelve words of a recovery phrase", async () => {
    const prose = "after opening that file the whole window went blank and never came back";
    expect((await send(report({ note: prose }))).status).toBe(201);
    const phrase = "abandon ability able about above absent absorb abstract absurd abuse access accident";
    expect((await send(report({ note: phrase }))).status).toBe(422);
    // The exemption is the note's alone: a console line may quote what someone wrote.
    const quoted = report({ console: [{ at: 1, source: "ConsoleWarn", message: prose.replace(/ \S+$/, " back again home"), stack: null, repeats: 1 }] });
    expect((await send(quoted)).status).toBe(422);
  });

  it("400 for a context field the server does not know, or one said twice", async () => {
    const field = (key) => ({ key, label: "x", value: "y", removable: false });
    expect((await send(report({ context: [field("username")] }))).status).toBe(400);
    expect((await send(report({ context: [field("build"), field("build")] }))).status).toBe(400);
    expect((await send(report({ context: [field("build")] }))).status).toBe(201);
  });

  it("400 for an unknown field, 413 over 96 KiB, 403 from another origin", async () => {
    expect((await send({ ...report(), screenshot: "x" })).status).toBe(400);
    expect((await send(report({ note: "x".repeat(100 * 1024) }))).status).toBe(413);
    expect((await send(report(), freshIp(), "https://evil.example")).status).toBe(403);
  });

  it(`at most ${REPORTS_PER_HOUR} an hour from one address; another address is unaffected`, async () => {
    const ip = freshIp();
    for (let i = 0; i < REPORTS_PER_HOUR; i += 1) expect((await send(report(), ip)).status).toBe(201);
    expect((await send(report(), ip)).status).toBe(429);
    expect((await send(report())).status).toBe(201);
  });

  it(`at most ${REPORTS_PER_HOUR_EVERYONE} an hour from everyone, and a refused sender uses none of it`, async () => {
    const store = ioFor(env).bugReports;
    const hour = 10_000_000; // far past every other test's
    const limits = { perAddress: 2, everyone: 4 };
    const admit = (who) => store.admit(who, hour, limits);
    expect([await admit("a"), await admit("a"), await admit("a"), await admit("a")]).toEqual([true, true, false, false]);
    expect([await admit("b"), await admit("c"), await admit("d"), await admit("b")]).toEqual([true, true, false, false]);
    const { results } = await env.CONTROL_DB.prepare("SELECT ip_hash, count FROM bug_report_attempts WHERE hour = ? ORDER BY ip_hash").bind(hour).all();
    expect(results).toEqual([{ ip_hash: "a", count: 2 }, { ip_hash: "b", count: 1 }, { ip_hash: "c", count: 1 }]);
    await env.CONTROL_DB.prepare("DELETE FROM bug_report_attempts WHERE hour = ?").bind(hour).run();
  });

  it("a full store refuses a new report and keeps every old one", async () => {
    const store = ioFor(env).bugReports;
    const count = async () => (await env.CONTROL_DB.prepare("SELECT count(*) AS c FROM bug_reports").first()).c;
    const before = await count();
    const row = (id) => ({ id, tenant: null, surface: "menu", contact: null, body: "{}" });
    expect(await store.insert(row("br_ffffffffffffffffffffff01"), Date.now(), before + 1)).toBe(true);
    expect(await store.insert(row("br_ffffffffffffffffffffff02"), Date.now(), before + 1)).toBe(false);
    expect(await count()).toBe(before + 1);
  });

  it("says reports are paused, never sent, when the store refused", async () => {
    const io = ioFor(env);
    const full = { ...io, bugReports: { admit: async () => true, insert: async () => false } };
    const request = () => new Request(`${ORIGIN}/api/bug-reports`, {
      method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(report()),
    });
    expect((await receiveBugReport(full, config(env), request())).status).toBe(503);
    expect((await receiveBugReport(io, config({ ...env, CONTROL_SERVER_KEY_SEED: undefined }), request())).status).toBe(503);
  });

  it("keeps no address: a keyed hash that another hour does not repeat, gone with its hour", async () => {
    const ip = "203.0.113.77";
    const at = Date.now();
    const hashes = [];
    const later = { ...ioFor(env), nowMs: () => at + 3_600_000 };
    for (const io of [{ ...ioFor(env), nowMs: () => at }, later]) {
      const spied = { ...io, bugReports: { admit: async (hash) => { hashes.push(hash); return false; } } };
      const request = new Request(`${ORIGIN}/api/bug-reports`, {
        method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(report()),
      });
      expect((await receiveBugReport(spied, config(env), request)).status).toBe(429);
    }
    const unkeyed = await Promise.all([ip, `citadel-bug-report-attempt:${ip}`, `${hourOf(at)}:${ip}`].map(async (text) =>
      [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("")));
    expect(new Set([...hashes, ...unkeyed]).size).toBe(5);
    expect(hashes.join()).not.toContain(ip);

    await send(report(), ip);
    const held = async () => (await env.CONTROL_DB.prepare("SELECT count(*) AS c FROM bug_report_attempts").first()).c;
    expect(await held()).toBeGreaterThan(0);
    await ioFor(env).bugReports.purge(Date.now() + 3_600_000);
    expect(await held()).toBe(0);
  });

  it("the purge deletes only reports past their 90 days", async () => {
    const store = ioFor(env).bugReports;
    const { id } = await (await send(report())).json();
    await store.purge(Date.now());
    expect(await store.get(id, Date.now())).not.toBeNull();
    await store.purge(Date.now() + RETENTION_MS + 1);
    expect(await env.CONTROL_DB.prepare("SELECT id FROM bug_reports WHERE id = ?").bind(id).first()).toBeNull();
  });
});
