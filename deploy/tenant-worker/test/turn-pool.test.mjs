/**
 * Our own relay servers: the configuration that names them (control/turn/pool-config.mjs), which of
 * them a member is given and in what order (pool.mjs), and what health checks change (health.mjs,
 * check.mjs). Cloudflare is answered at the fetch boundary (helpers.mjs `outbound`). That a server
 * accepts these credentials is proved against a real coturn in deploy/turn/test.
 */
import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IceMinter } from "../control/ice.mjs";
import { turnConfig } from "../control/http.mjs";
import { SCHEDULES, runScheduled } from "../control/scheduled.mjs";
import { checkPool } from "../control/turn/check.mjs";
import { FRESH_SECONDS, TurnHealthStore } from "../control/turn/health.mjs";
import { labelFor, orderFor } from "../control/turn/pool.mjs";
import { CLOUDFLARE_IDENTITY } from "../control/turn/cloudflare.mjs";
import { identityOf, parsePool, turnPool } from "../control/turn/pool-config.mjs";
import inventory from "../../turn/inventory.json";
import { outbound, production, productionEnv } from "./helpers.mjs";

const NOW = 1_800_000_000;
const TTL = 3600;
const A = { id: "turn1", host: "turn1.example.net", ...identityOf("turn1"), secret: "a".repeat(64) };
const B = { id: "turn2", host: "turn2.example.net", ...identityOf("turn2"), secret: "b".repeat(64) };
const C = { id: "turn3", host: "turn3.example.net", label: "Relay 3", region: "Elsewhere", country: "FR", priority: 0, secret: "c".repeat(64) };
const entryOf = ({ id, host }) => ({ id, host });
const cloudflare = { keyId: "key", token: "token" };
const working = (...servers) => servers.map((s) => ({ server_id: s.id, failures: 0, checked_at: NOW }));
const failing = (...servers) => servers.map((s) => ({ server_id: s.id, failures: 2, checked_at: NOW }));

async function mint(member, { servers = [A, B], readings = working(...servers), key = null, tenantId = "tenant-1", tier = {} } = {}) {
  const limits = { tier: "team", relay_gb_included: 1, ...tier };
  const io = { fetch: (url, init) => fetch(url, init), nowMs: () => NOW * 1000, readings: async () => readings };
  return new IceMinter({ ttl: TTL, servers, cloudflare: key }, io, () => ({ tenantId, limits, bytesIn: 0 })).mint(member);
}
const urls = (answer) => answer.ice_servers.flatMap((s) => s.urls);
const firstHost = (answer) => urls(answer)[0].split(":")[1];
const members = Array.from({ length: 400 }, (_, i) => `member-${i}`);

afterEach(() => vi.restoreAllMocks());

describe("TURN_POOL", () => {
  const entry = (extra) => JSON.stringify([{ id: "turn1", host: "turn1.example.net", ...extra }]);
  it("is a list of ids and hosts; anything malformed refuses the whole list", () => {
    expect(parsePool("[]")).toEqual([]);
    expect(parsePool(entry())).toEqual([{ id: "turn1", host: "turn1.example.net", ...identityOf("turn1") }]);
    for (const bad of [
      "", "{}", "null", "[null]", "[1]", '["turn1"]', entry({ id: "Turn 1" }), entry({ id: undefined }), entry({ host: "turn1" }), entry({ host: "turn:turn1.example.net" }),
      entry({ host: "turn1.example.net:443" }), entry({ secret: "x" }), entry({ label: "x" }), JSON.stringify([A, A].map(entryOf)), JSON.stringify([entryOf(C)]),
    ]) expect(() => parsePool(bad), bad).toThrow(/TURN_POOL/);
    expect(() => turnPool({})).toThrow(/TURN_POOL is not set/);
  });

  it("offers only a server whose secret is set and whole, and never says the secret", () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});
    const TURN_POOL = JSON.stringify([A, B].map(entryOf));
    expect(turnPool({ TURN_POOL, TURN_SECRET_TURN1: `${A.secret}\n`, TURN_SECRET_TURN2: "short-secret" })).toEqual([A]);
    expect(turnPool({ TURN_POOL, TURN_SECRET_TURN1: A.secret })).toEqual([A]);
    expect(said.mock.calls.flat()).toEqual([
      "[turn] TURN_SECRET_TURN2 is not 64 lowercase hex characters: turn2 is not offered",
      "[turn] TURN_SECRET_TURN2 is not set: turn2 is not offered",
    ]);
  });

  it("names each server as inventory.json does, and refuses one it does not describe", () => {
    for (const server of inventory.servers) expect(identityOf(server.id)).toEqual({ label: server.label, region: server.region, country: server.country, priority: server.priority });
    expect(() => identityOf("turn3")).toThrow(/not a server of deploy\/turn\/inventory.json/);
    for (const bad of [{ label: "" }, { region: undefined }, { label: "x".repeat(41) }, { region: "turn1.avarok.net:443" }, { label: "<b>" }]) {
      expect(() => identityOf("turn1", [{ id: "turn1", label: "Relay", region: "US", country: "US", priority: 0, ...bad }]), JSON.stringify(bad)).toThrow(/needs a label and a region/);
    }
    // A flag is drawn from exactly two capital letters: anything else, or none, is refused, never guessed.
    for (const country of [undefined, null, "", "us", "USA", "U1", "🇺🇸"]) {
      expect(() => identityOf("turn1", [{ id: "turn1", label: "Relay", region: "US", country, priority: 0 }]), String(country)).toThrow(/needs a country/);
    }
    for (const priority of [undefined, -1, 256, 1.5, "0"]) {
      expect(() => identityOf("turn1", [{ id: "turn1", label: "Relay", region: "US", country: "US", priority }]), String(priority)).toThrow(/needs a priority/);
    }
  });

  it("in production names servers that exist, by the host their certificate is for", () => {
    const known = inventory.servers.map(({ id, host, label, region, country, priority }) => ({ id, host, label, region, country, priority }));
    const listed = parsePool(production().vars.TURN_POOL);
    expect(parsePool(JSON.stringify(known.map(entryOf)))).toEqual(known);
    for (const server of listed) expect(known).toContainEqual(server);
    // Owner decision 1 (2026-12-16): both of our relays are handed out, Cloudflare's beside them.
    expect(listed.map(({ id }) => id)).toEqual(inventory.servers.map(({ id }) => id));
    // Owner addition (2026-12-16): ours rank above Cloudflare's.
    for (const { priority } of listed) expect(priority).toBeLessThan(CLOUDFLARE_IDENTITY.priority);
    const set = Object.fromEntries(listed.map(({ id }) => [`TURN_SECRET_${id.toUpperCase()}`, A.secret]));
    expect(turnConfig(productionEnv(set)).servers).toHaveLength(listed.length);
  });
});

describe("what a member is given", () => {
  it("UDP to one server, TCP and TLS on 443 to the other, then TLS to the first: every transport, two servers, names only", async () => {
    const answer = await mint("alice");
    const [first, second] = firstHost(answer) === A.host ? [A, B] : [B, A];
    expect(urls(answer)).toEqual([`turn:${first.host}:3478?transport=udp`, `turn:${second.host}:3478?transport=tcp`, `turns:${second.host}:443?transport=tcp`, `turns:${first.host}:443?transport=tcp`]);
    expect(answer.expires_at).toBe(NOW + TTL);
    for (const s of answer.ice_servers) {
      const named = s.urls[0].includes(A.host) ? A : B;
      expect({ label: s.label, region: s.region, country: s.country, priority: s.priority }).toEqual({ label: named.label, region: named.region, country: named.country, priority: named.priority });
      expect(JSON.stringify([s.label, s.region])).not.toMatch(/example\.net|avarok\.net|\d+\.\d+\.\d+/);
      expect(s.username).toMatch(new RegExp(`^${NOW + TTL}:[0-9a-f]{24}\\.[0-9a-f]{24}$`));
      expect(s.credential).toMatch(/^[A-Za-z0-9+/]{27}=$/);
    }
    // Each server's credential is made with its own secret.
    expect(answer.ice_servers[0].credential).not.toBe(answer.ice_servers[1].credential);
    expect(answer.ice_servers[0].credential).toBe(answer.ice_servers[3].credential);
    for (const { secret } of [A, B]) expect(JSON.stringify(answer)).not.toContain(secret);
  });

  it("with one server, each of its transports", async () => {
    expect(urls(await mint("alice", { servers: [A] }))).toEqual([`turn:${A.host}:3478?transport=udp`, `turn:${A.host}:3478?transport=tcp`, `turns:${A.host}:443?transport=tcp`]);
  });

  it("spreads members over the servers, and the same member gets the same order", async () => {
    const counts = {};
    for (const m of members) counts[firstHost(await mint(m, { servers: [A, B, C] }))] = (counts[firstHost(await mint(m, { servers: [A, B, C] }))] ?? 0) + 1;
    for (const s of [A, B, C]) expect(counts[s.host]).toBeGreaterThan(members.length / 3 - 45);
    expect(urls(await mint("alice"))).toEqual(urls(await mint("alice")));
  });

  it("a server that leaves moves only the members it was first for", async () => {
    for (const m of members.slice(0, 100)) {
      const before = await orderFor([A, B, C], m);
      expect(await orderFor([A, C], m)).toEqual(before.filter((s) => s !== B));
    }
  });

  it("labels say nothing: they differ by member, workspace, day and server, and hold no name", async () => {
    const label = (over) => Object.values({ secret: A.secret, tenantId: "t", memberId: "alice", at: NOW, ...over });
    const all = await Promise.all([{}, { memberId: "bob" }, { tenantId: "u" }, { at: NOW + 86400 }, { secret: B.secret }].map((o) => labelFor(...label(o))));
    expect(new Set(all).size).toBe(5);
    const [mine, bobs, theirs] = all.map((l) => l.split("."));
    expect(bobs[0]).toBe(mine[0]); // one workspace's use can be added up
    expect(theirs[0]).not.toBe(mine[0]);
    // Parts that join to the same text are still different people.
    expect(await labelFor(A.secret, "t", "u.alice", NOW)).not.toBe(await labelFor(A.secret, "t.u", "alice", NOW));
  });
});

describe("a server the checks find down", () => {
  it("is left out after two failures in a row; one failure, or an old one, is not enough", async () => {
    const hosts = async (readings) => new Set(urls(await mint("alice", { readings })).map((u) => u.split(":")[1]));
    expect(await hosts([...working(A), ...failing(B)])).toEqual(new Set([A.host]));
    expect(await hosts([...working(A), { server_id: B.id, failures: 1, checked_at: NOW }])).toEqual(new Set([A.host, B.host]));
    expect(await hosts([...working(A), { server_id: B.id, failures: 9, checked_at: NOW - FRESH_SECONDS - 1 }])).toEqual(new Set([A.host, B.host]));
  });

  it("the list is never empty: no data, unreadable data, or every server failing still offers all", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await new TurnHealthStore({ prepare: () => { throw new Error("no such table"); } }).readings()).toEqual([]);
    for (const readings of [[], failing(A, B)]) expect(urls(await mint("alice", { readings }))).toHaveLength(4);
  });
});

describe("Cloudflare beside our own servers", () => {
  const CF = "turns:turn.cloudflare.com:443?transport=tcp";
  it("is not asked while two of ours are known to work", async () => {
    const { calls } = outbound();
    expect(urls(await mint("alice", { key: cloudflare }))).not.toContain(CF);
    expect(calls).toHaveLength(0);
  });
  it("is added last, over TLS only, when fewer are, and the answer lasts no longer than either", async () => {
    outbound();
    for (const readings of [[], [...working(A), ...failing(B)]]) {
      const answer = await mint("alice", { key: cloudflare, readings });
      expect(urls(answer).at(-1)).toBe(CF);
      expect(urls(answer).filter((u) => u.includes("cloudflare"))).toEqual([CF]);
      expect(answer.expires_at).toBe(NOW + TTL);
    }
  });
  it("answers alone when all of ours are known to fail, and ours still do when it refuses", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    outbound();
    const alone = urls(await mint("alice", { key: cloudflare, readings: failing(A, B) }));
    expect(alone).toContain("turn:turn.cloudflare.com:3478?transport=udp");
    expect(alone.join()).not.toContain("example.net");
    vi.restoreAllMocks();
    outbound({ turn: { status: 500, body: {} } });
    expect(urls(await mint("alice", { key: cloudflare, readings: failing(A, B) }))).toHaveLength(4);
  });
});

describe("the scheduled check", () => {
  const store = () => new TurnHealthStore(env.CONTROL_DB);
  const readingOf = async (id) => (await store().readings()).find((r) => r.server_id === id);
  const io = (open) => ({ nowMs: () => NOW * 1000, now: () => NOW, turnHealth: store(), turnLinks: { open, md5: null } });

  it("counts failures in a row, sounds the alarm once, and a success clears them", async () => {
    const alarm = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const down = io(async () => { throw new Error("connection refused"); });
    for (let run = 1; run <= 3; run += 1) {
      await checkPool(down, { servers: [A] });
      expect(await readingOf(A.id)).toMatchObject({ failures: run, checked_at: NOW });
    }
    expect(alarm.mock.calls.flat().filter((l) => l.startsWith("[turn] ALARM turn1"))).toHaveLength(1);
    expect(await store().record(A.id, true, "ok", NOW + 60)).toEqual({ failures: 0, before: 3 });
    expect(await readingOf(A.id)).toMatchObject({ failures: 0, checked_at: NOW + 60 });
  });

  it("runs on exactly the schedules wrangler.toml has; another is an error, not a silent nothing", async () => {
    expect(production().triggers.crons.toSorted()).toEqual(SCHEDULES.toSorted());
    await runScheduled("* * * * *", io(null), { publishedDomain: null }, { servers: [] });
    await expect(runScheduled("0 0 * * *", io(null), null, { servers: [] })).rejects.toThrow(/no job for the schedule/);
  });
});
