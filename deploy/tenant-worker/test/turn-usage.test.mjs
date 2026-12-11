/** What our relay servers measured (control/turn/usage.mjs): their signed reports, and the monitor's comparison. */
import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ioFor } from "../control/dispatch.mjs";
import { workspaceTag } from "../control/turn/pool.mjs";
import { measuredFor, receiveTurnUsage, SIGNATURE_HEADER, underReported } from "../control/turn/usage.mjs";

const NOW = 1_800_000_000;
const DAY = 86400;
const A = { id: "turn1", host: "turn1.example.net", secret: "a".repeat(64) };
const B = { id: "turn2", host: "turn2.example.net", secret: "b".repeat(64) };
const servers = [A, B];
const io = { ...ioFor(env), now: () => NOW };
const tag = (n) => String(n).repeat(24);
const utf8 = new TextEncoder();

async function post(report, { secret = A.secret, signature = null } = {}) {
  const body = typeof report === "string" ? report : JSON.stringify(report);
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = Array.from(new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8.encode(`citadel-turn-usage\n${body}`))), (b) => b.toString(16).padStart(2, "0")).join("");
  const headers = { [SIGNATURE_HEADER]: signature ?? signed };
  return receiveTurnUsage(io, { servers }, new Request("https://work.avarok.net/api/turn-usage", { method: "POST", body, headers }));
}
const stored = (t) => io.turnUsage.measured([t], 0, NOW + DAY);

afterEach(() => vi.restoreAllMocks());

describe("a relay's report", () => {
  it("is added up by tag, and counts once however often it is sent", async () => {
    const report = { server: "turn1", at: NOW, tags: { [tag(1)]: 500, [tag(2)]: 7 } };
    for (let i = 0; i < 2; i += 1) expect((await post(report)).status).toBe(200);
    expect((await post({ server: "turn1", at: NOW - 3600, tags: { [tag(1)]: 20 } })).status).toBe(200);
    expect((await post({ server: "turn2", at: NOW, tags: { [tag(1)]: 3 } }, { secret: B.secret })).status).toBe(200);
    expect([await stored(tag(1)), await stored(tag(2)), await stored(tag(3))]).toEqual([523, 7, 0]);
  });

  it("is refused unsigned, signed by another server, altered, or for a server we do not have", async () => {
    const report = { server: "turn1", at: NOW, tags: { [tag(4)]: 1 } };
    for (const bad of [{ signature: "" }, { signature: "0".repeat(64) }, { signature: "zz" }, { secret: B.secret }]) expect((await post(report, bad)).status).toBe(401);
    expect((await post({ ...report, server: "turn9" })).status).toBe(401);
    expect(await stored(tag(4))).toBe(0);
  });

  it("is refused when malformed, from the future, or too old to be a retry", async () => {
    const good = { server: "turn1", at: NOW, tags: { [tag(5)]: 1 } };
    for (const bad of ["{", "null", { ...good, tags: null }, { ...good, tags: { alice: 1 } }, { ...good, tags: { [tag(5)]: -1 } }, { ...good, tags: { [tag(5)]: 1.5 } }, { ...good, at: NOW + 3600 }, { ...good, at: NOW - 15 * DAY }]) {
      expect((await post(bad)).status, JSON.stringify(bad)).toBe(400);
    }
    expect(await stored(tag(5))).toBe(0);
  });
});

describe("what a workspace's agents reported, beside what we measured", () => {
  it("finds the workspace's bytes on every server and day of the period, and nobody else's", async () => {
    const period = { period_start: NOW - 3 * DAY, period_end: NOW + 27 * DAY };
    const today = Math.floor(NOW / DAY);
    const report = async (server, day, tenant, at, bytes) =>
      expect((await post({ server: server.id, at, tags: { [await workspaceTag(server.secret, tenant, day)]: bytes } }, { secret: server.secret })).status).toBe(200);
    await report(A, today, "mine", NOW - 10, 100);
    await report(B, today + 1, "mine", NOW - 11, 20); // expires after midnight
    await report(A, today - 2, "mine", NOW - 2 * DAY, 3);
    await report(A, today - 4, "mine", NOW - 4 * DAY, 1000); // the period before
    await report(A, today, "theirs", NOW - 12, 5000);
    expect(await measuredFor(io, servers, "mine", period)).toBe(123);
    expect(await measuredFor(io, [], "mine", period)).toBe(0);
  });

  it("says so only for a gigabyte and a quarter more than reported", () => {
    expect(underReported(0.9e9, 0)).toBe(false);
    expect(underReported(2e9, 0)).toBe(true);
    expect(underReported(120e9, 100e9)).toBe(false);
    expect(underReported(130e9, 100e9)).toBe(true);
  });
});
