/** The delete, against a stand-in account: what it removes, what it refuses, and that it can be run at any point. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { cloudflare } from "../cloudflare.mjs";
import { deleteEnvironment, judge, overdue } from "../delete.mjs";
import { dryGithub, dryTransport, standInAccount, standInEnvironment } from "../dry.mjs";
import { githubIssue } from "../issue.mjs";
import { CLASSES, D1, DUE_HOURS, TARGET, WORKER } from "../names.mjs";
import { githubRecord } from "../record.mjs";

function world({ made = true, hours = 1 } = {}) {
  const account = standInAccount();
  const rows = [], issues = [], sent = [], now = new Date("2026-12-28T12:00:00Z");
  if (made) standInEnvironment(account, rows, issues, { since: new Date(now - hours * 3600_000).toISOString() });
  const others = JSON.stringify(standInAccount());
  const transport = dryTransport(account, (line) => sent.push(line));
  const github = dryGithub(rows, issues, () => {});
  const io = { cf: cloudflare(TARGET, transport), record: githubRecord(github, "0".repeat(40)), issue: githubIssue(github), now: () => now, say: (l) => sent.push(l), pause: async () => {} };
  const writes = () => sent.filter((l) => /^API {2}(POST|PUT|DELETE)/.test(l));
  /** Production and staging, exactly as they were. */
  const othersIntact = () => {
    const now = structuredClone(account), then = JSON.parse(others);
    for (const kind of ["worker", "d1", "route", "namespace"]) for (const r of then[kind]) assert.ok(now[kind].some((x) => JSON.stringify(x) === JSON.stringify(r)), `${kind} ${JSON.stringify(r)}`);
  };
  return { account, rows, issues, sent, io, transport, writes, othersIntact };
}
const ours = (a) => [...a.worker.filter((w) => w.id === WORKER), ...a.d1.filter((d) => d.name === D1), ...a.route.filter((r) => r.script === WORKER), ...a.namespace.filter((n) => n.script === WORKER)];

test("removes the route, empties and removes the Worker, removes the database, and says it is gone", async () => {
  const w = world();
  assert.equal(await deleteEnvironment(w.io), "deleted");
  assert.deepEqual(w.writes().map((l) => l.replace(/[0-9a-f-]{32,36}/g, "ID").replace(/ \{.*/, "")), [
    "API  DELETE /zones/ID/workers/routes/ID",
    `API  PUT /accounts/ID/workers/scripts/${WORKER}`,
    `API  DELETE /accounts/ID/workers/scripts/${WORKER}?force=true`,
    "API  DELETE /accounts/ID/d1/database/ID",
  ]);
  assert.deepEqual(ours(w.account), []);
  assert.match(w.sent.at(-1), /PROVED GONE/);
  assert.equal(w.issues[0].state, "closed");
  w.othersIntact();
});

test("a second run finds nothing to do and writes nothing", async () => {
  const w = world();
  await deleteEnvironment(w.io);
  w.sent.length = 0;
  assert.equal(await deleteEnvironment(w.io), "nothing");
  assert.deepEqual(w.writes(), []);
});

test("finishes from a create, or a delete, that stopped after any of its notes", async () => {
  const kinds = { d1: "d1", worker: "worker", namespace: "namespace", route: "route" };
  for (let kept = 1; kept <= 6; kept++) {
    const w = world();
    // The record up to `kept`, and only what it had made by then.
    w.rows.length = kept;
    const has = new Set(w.rows.map((r) => `${r.payload.kind} ${r.payload.id}`));
    const worker = [...has].some((h) => h.startsWith("worker"));
    for (const kind of Object.values(kinds)) {
      const id = { d1: "uuid", worker: "tag" }[kind] ?? "id";
      w.account[kind] = w.account[kind].filter((r) => !ours(w.account).includes(r) || has.has(`${kind} ${r[id]}`) || (kind === "namespace" && worker));
    }
    assert.equal(await deleteEnvironment(w.io), "deleted", `kept ${kept}`);
    assert.deepEqual(ours(w.account), [], `kept ${kept}`);
    w.othersIntact();
  }
  for (const failing of ["routes/", "scripts/", "database/"]) {
    const w = world();
    const { request } = w.transport;
    let once = true;
    w.transport.request = async (r) => (once && r.method === "DELETE" && r.path.includes(failing) ? ((once = false), { status: 500, json: { success: false } }) : request(r));
    await assert.rejects(deleteEnvironment(w.io), /HTTP 500/, failing);
    assert.equal(await deleteEnvironment(w.io), "deleted", failing);
    assert.deepEqual(ours(w.account), []);
  }
});

test("a thing with our name and another id is refused, and then nothing at all is removed", async () => {
  for (const [kind, key] of [["worker", "tag"], ["d1", "uuid"], ["route", "id"]]) {
    const w = world();
    ours(w.account).find((r) => w.account[kind].includes(r))[key] = "f".repeat(32);
    await assert.rejects(deleteEnvironment(w.io), /does not have the recorded id/, kind);
    assert.deepEqual(w.writes(), [], kind);
  }
});

test("a recorded id that now has another name is refused", async () => {
  const w = world();
  w.account.d1.find((d) => d.name === D1).name = "renamed";
  await assert.rejects(deleteEnvironment(w.io), /does not have the recorded id/);
  assert.deepEqual(w.writes(), []);
});

test("something of ours that was made and never recorded is reported, not removed", async () => {
  const lost = world();
  lost.rows.length = lost.issues.length = 0;
  await assert.rejects(deleteEnvironment(lost.io), /not in the record: .*worker citadel-tenant-vpn-proof/);
  const intended = world();
  Object.assign(intended.rows.find((r) => r.payload.kind === "d1").payload, { state: "intended", id: null });
  await assert.rejects(deleteEnvironment(intended.io), /its id was never recorded/);
  for (const w of [lost, intended]) assert.deepEqual(w.writes(), []);
});

test("a record naming production's or staging's things is refused before anything is asked", async () => {
  for (const [kind, name] of [["worker", "citadel-tenant"], ["worker", "citadel-tenant-staging"], ["d1", "citadel-control"], ["d1", "citadel-control-staging"], ["route", "work.avarok.net/*"], ["route", "*.staging.avarok.net/*"], ["worker", ""]]) {
    const w = world();
    w.rows.push({ ...w.rows[1], id: 99, payload: { env: "0123456789ab", kind, name, id: "x".repeat(32), state: "made" } });
    await assert.rejects(deleteEnvironment(w.io), /never writes/, name);
    assert.deepEqual(w.sent, []);
  }
});

test("a listing without production in it is not believed", async () => {
  for (const [kind, key, name] of [["worker", "id", "citadel-tenant"], ["d1", "name", "citadel-control"], ["route", "pattern", "work.avarok.net/*"], ["namespace", "script", "citadel-tenant"]]) {
    const w = world();
    w.account[kind] = w.account[kind].filter((r) => r[key] !== name);
    await assert.rejects(deleteEnvironment(w.io), /not trusting it/, kind);
    assert.deepEqual(w.writes(), []);
  }
});

test("something just made and not listed yet is waited for, not taken as gone", async () => {
  const w = world();
  const [late] = w.account.d1.splice(w.account.d1.findIndex((d) => d.name === D1), 1);
  w.io.pause = async () => { if (!w.account.d1.includes(late)) w.account.d1.push(late); };
  assert.equal(await deleteEnvironment(w.io), "deleted");
  assert.ok(w.writes().some((l) => l.endsWith(`/d1/database/${late.uuid}`)), "the late database is removed");
  assert.deepEqual(ours(w.account), []);
});

test("a refused empty upload does not stop the removal; something left at the end fails it", async () => {
  const w = world();
  const { request } = w.transport;
  w.transport.request = async (r) => (r.method === "PUT" ? { status: 400, json: { success: false } } : request(r));
  assert.equal(await deleteEnvironment(w.io), "deleted");
  assert.ok(w.sent.some((l) => l.includes("WARNING: the empty upload was refused")));
  const stuck = world();
  const real = stuck.transport.request;
  stuck.transport.request = async (r) => (r.path.includes("/namespaces") ? { status: 200, json: { success: true, result: [...standInAccount().namespace, ...CLASSES.map((c, i) => ({ script: WORKER, class: c, id: String(803 + i).padStart(32, "0") }))] } } : real(r));
  await assert.rejects(deleteEnvironment(stuck.io), /still there after the delete: namespace/);
  assert.notEqual(stuck.rows.at(-1).payload.kind, "environment", "still recorded as up, so the next hour tries again");
});

test("a lost record is never nothing to do: the open issue fails both the check and the delete", async () => {
  const w = world();
  w.rows.length = 0;
  for (const kind of ["worker", "d1", "route", "namespace"]) w.account[kind] = w.account[kind].filter((r) => !ours(w.account).includes(r));
  for (const run of [overdue, deleteEnvironment]) await assert.rejects(run(w.io), /#1 says an environment is up and the record does not/);
  assert.equal(w.issues[0].state, "open");
  // Someone else's issue of the same title is not one of ours.
  w.issues[0].user = { login: "someone" };
  assert.equal(await overdue(w.io), false);
});

test("the unattended delete judges the age again, so one made meanwhile is left alone", async () => {
  const fresh = world({ hours: DUE_HOURS - 0.1 });
  assert.equal(await overdue(fresh.io), false);
  assert.equal(await deleteEnvironment(fresh.io, { ifDue: true }), "not due");
  assert.deepEqual([fresh.writes(), fresh.issues[0].state], [[], "open"]);
  assert.equal(await deleteEnvironment(fresh.io), "deleted", "asked for by a person, it goes at any age");
  const old = world({ hours: DUE_HOURS });
  assert.equal(await overdue(old.io), true);
  assert.equal(await deleteEnvironment(old.io, { ifDue: true }), "deleted");
});

test("a record that never got its environment note still ends", async () => {
  const w = world();
  w.rows.splice(0, 1);
  assert.equal(await deleteEnvironment(w.io), "deleted");
  assert.equal(await deleteEnvironment(w.io), "nothing");
});

test("the end is judged by recorded id too, and with production still listed", async () => {
  const renamed = world();
  const real = renamed.transport.request;
  renamed.transport.request = async (r) => {
    if (r.method !== "DELETE" || !r.path.includes("/d1/")) return real(r);
    renamed.account.d1.find((d) => d.name === D1).name = "renamed";
    return { status: 200, json: { success: true, result: null } };
  };
  await assert.rejects(deleteEnvironment(renamed.io), /still there after the delete: d1 renamed/);
  const blind = world();
  const request = blind.transport.request;
  blind.transport.request = async (r) => { const answer = await request(r); if (r.method === "DELETE" && r.path.includes("/d1/")) blind.account.worker.length = 0; return answer; };
  await assert.rejects(deleteEnvironment(blind.io), /not trusting it/);
  for (const w of [renamed, blind]) assert.equal(w.issues[0].state, "open");
});

test("judged: another's name, a name that came back after it was gone, and one name twice are refused", () => {
  const listed = (over) => ({ worker: [], d1: [], route: [], namespace: [], ...over });
  const db = { kind: "d1", name: D1, id: "a", state: "made" };
  assert.match(judge([{ kind: "worker", name: "citadel-tenant", id: "p", state: "made" }], listed({ worker: [{ name: "citadel-tenant", id: "p" }] })).refusals[0], /not a name of this environment/);
  assert.match(judge([{ ...db, state: "gone" }], listed({ d1: [{ name: D1, id: "a" }] })).refusals[0], /recorded as gone and is there/);
  assert.match(judge([db], listed({ d1: [{ name: D1, id: "a" }, { name: D1, id: "b" }] })).refusals[0], /does not have the recorded id/);
});
