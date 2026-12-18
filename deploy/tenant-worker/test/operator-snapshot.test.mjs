/**
 * What the operator dashboard is told (control/operator-snapshot.mjs, operator-store.mjs,
 * operator-live.mjs) and the history the monitor appends for it (operator_daily), against the
 * real D1 and real tenant objects. The point of each: counts only, never a name, a report's body,
 * a contact, a claim fingerprint or an id.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ioFor } from "../control/dispatch.mjs";
import { dayOf, FETCH_INTERVAL_MS, OperatorStore } from "../control/operator-store.mjs";
import { shapeSnapshot, versionOf } from "../control/operator-snapshot.mjs";
import { liveCounts } from "../control/operator-live.mjs";
import { freeTenant, monitorOf, tenantRow } from "./helpers.mjs";

const DAY = 86_400_000;
const store = () => new OperatorStore(env.CONTROL_DB);
const snapshotAt = async (nowMs) => shapeSnapshot(await store().snapshotRows(nowMs), nowMs);

/** A problem report as bug-reports.mjs stores one, with the context the UI sends. */
async function report(surface, build, agent, secret) {
  const body = JSON.stringify({
    format: 1, surface, note: secret, contact: null, console: [], crumbs: [], trail: [],
    context: [{ key: "build", label: "App version", value: build, removable: false }, { key: "agent", label: "Citadel agent", value: agent, removable: true }],
  });
  const id = `br_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`;
  expect(await ioFor(env).bugReports.insert({ id, tenant: null, surface, contact: "someone@work.avarok.net", body }, Date.now(), 2000)).toBe(true);
}

describe("versions in problem reports", () => {
  it("are shown only when version-shaped", () => {
    expect(versionOf("build", "seq 1734512345")).toBe("seq 1734512345");
    expect(versionOf("build", "Mallory's laptop")).toBe("other");
    expect(versionOf("agent", "0.15.30 (macOS)")).toBe("0.15.30");
    expect(versionOf("agent", "0.15.30")).toBe("0.15.30");
    expect(versionOf("agent", "not connected")).toBe("not connected");
    expect(versionOf("agent", "0.15.30 (call me on 555-0100)")).toBe("other");
    expect(versionOf("agent", null)).toBe("other");
  });
});

describe("the snapshot", () => {
  it("counts a workspace's accounts and activity after the monitor, under its slug only", async () => {
    const { slug } = await freeTenant("op-snap");
    await monitorOf(slug)();
    const row = await tenantRow(slug);
    const snap = await snapshotAt(Date.now());
    expect(snap.accounts.by_workspace.find((w) => w.workspace === slug)).toMatchObject({ tier: "free", accounts: 0 });
    expect(snap.activity.by_workspace.find((w) => w.workspace === slug)).toMatchObject({ active_seconds: expect.any(Number), peak_connections: 0 });
    expect(snap.relay.by_workspace.find((w) => w.workspace === slug)).toMatchObject({ relay_bytes: 0, overage_gb: 0 });
    expect(snap.workspaces.active).toBeGreaterThanOrEqual(1);
    expect(snap.workspaces.by_tier.free).toBeGreaterThanOrEqual(1);
    expect(snap.as_of_ms).toBeGreaterThan(Date.now() - 60_000);
    const text = JSON.stringify(snap);
    for (const secret of [row.tenant_id, row.display_name, row.claim_hash]) expect(text).not.toContain(secret);
  });

  it("counts problem reports by surface, day and version, never their bodies or contacts", async () => {
    const before = await snapshotAt(Date.now());
    await report("op-chat", "seq 41", "0.15.30 (macOS)", "my password is hunter2");
    await report("op-chat", "seq 41", "not connected", "second note");
    await report("op-files", "Mallory", "0.15.29 (Linux)", "third note");
    const snap = await snapshotAt(Date.now());
    expect(snap.bug_reports.total - before.bug_reports.total).toBe(3);
    expect(snap.bug_reports.by_surface).toEqual(expect.arrayContaining([{ surface: "op-chat", count: 2 }, { surface: "op-files", count: 1 }]));
    expect(snap.bug_reports.by_day.at(-1).day).toBe(dayOf(Date.now()));
    expect(snap.bug_reports.app_versions).toEqual(expect.arrayContaining([{ version: "seq 41", count: 2 }, { version: "other", count: 1 }]));
    const agents = Object.fromEntries(snap.bug_reports.agent_versions.map((v) => [v.version, v.count]));
    expect(agents).toMatchObject({ "0.15.30": 1, "0.15.29": 1, "not connected": 1 });
    const text = JSON.stringify(snap);
    for (const secret of ["hunter2", "second note", "someone@", "Mallory", "macOS"]) expect(text).not.toContain(secret);
  });

  it("is null as of no sample at all, rather than now", () => {
    const empty = { tenants: [], accounts: [], usage: [], turnHealth: [], turnBytes: [], daily: [], newWorkspaces: 0, reportDays: [], surfaces: [], versions: [] };
    expect(shapeSnapshot(empty, 5).as_of_ms).toBeNull();
    expect(shapeSnapshot(empty, 5).growth).toEqual({ daily: [], new_workspaces_7d: 0, new_accounts_7d: null });
  });

  it("names a relay server by id and failures, never its detail text", async () => {
    await env.CONTROL_DB.prepare("INSERT INTO turn_health (server_id, failures, detail, checked_at) VALUES ('op-relay', 2, 'refused by 203.0.113.9', 1)").run();
    const snap = await snapshotAt(Date.now());
    expect(snap.relay.turn_servers).toContainEqual({ server_id: "op-relay", failures: 2, checked_at_ms: 1000 });
    expect(JSON.stringify(snap)).not.toContain("203.0.113.9");
  });
});

describe("growth history (operator_daily)", () => {
  it("is appended by the monitor once per day: a second sample that day changes nothing", async () => {
    const { slug } = await freeTenant("op-daily");
    const { tenant_id } = await tenantRow(slug);
    await monitorOf(slug)();
    await store().recordDaily(tenant_id, "free", 99, Date.now());
    const rows = (await env.CONTROL_DB.prepare("SELECT * FROM operator_daily WHERE tenant_id = ?").bind(tenant_id).all()).results;
    expect(rows).toEqual([expect.objectContaining({ day: dayOf(Date.now()), tier: "free", accounts: 0 })]);
  });

  it("makes the daily series and the week's new accounts", async () => {
    const t0 = Date.parse("2031-03-01T12:00:00Z");
    await store().recordDaily("op-growth-a", "free", 3, t0);
    await store().recordDaily("op-growth-a", "free", 5, t0 + 7 * DAY);
    await store().recordDaily("op-growth-b", "team", 4, t0 + 7 * DAY);
    const snap = await snapshotAt(t0 + 7 * DAY);
    expect(snap.growth.daily.filter((d) => d.day >= "2031-03-01")).toEqual([
      { day: "2031-03-01", workspaces: 1, accounts: 3 },
      { day: "2031-03-08", workspaces: 2, accounts: 9 },
    ]);
    expect(snap.growth.new_accounts_7d).toBe(6);
  });
});

describe("the Fetch-new gate", () => {
  it("admits one fetch a minute, atomically, and says when the next may come", async () => {
    const t = Date.parse("2031-06-01T00:00:00Z");
    expect(await store().claimFetch(t)).toEqual({ admitted: true });
    expect(await store().claimFetch(t + 1)).toEqual({ admitted: false, retry_after_ms: FETCH_INTERVAL_MS - 1 });
    expect(await store().claimFetch(t + FETCH_INTERVAL_MS - 1)).toEqual({ admitted: false, retry_after_ms: 1 });
    const racing = await Promise.all([store().claimFetch(t + FETCH_INTERVAL_MS), store().claimFetch(t + FETCH_INTERVAL_MS)]);
    expect(racing.filter((r) => r.admitted)).toHaveLength(1);
  });
});

describe("live counts", () => {
  it("take counts from an object's stats and nothing else", () => {
    const stats = {
      running: true, exit: null, accepted: 4, display_name: "Acme Ltd",
      master_password_sha256_prefix: "abcd", // ggignore: a fake prefix, the field liveCounts must drop
      connections: [{ n: "c1", frames: 9, bytes_in: 1, bytes_out: 2, opened_ms: 3 }],
      stored: { citadel_cnacs: { rows: 8, max_bin_bytes: 4000 } },
      usage: { connections: 1, peak_connections: 3, active_seconds: 60, bytes_in: 5 },
    };
    expect(liveCounts(stats)).toEqual({ running: true, connections_now: 1, accounts: 8, peak_connections: 3, active_seconds: 60 });
  });
});
