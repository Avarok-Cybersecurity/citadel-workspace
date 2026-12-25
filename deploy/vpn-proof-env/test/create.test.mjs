/** The create, against a stand-in account: what it makes and notes, what stops it, and what a failure leaves. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { INCLUDED, judgeUsage, preflight } from "../check.mjs";
import { proofConfig, proofSecrets, TURNSTILE_ALWAYS_FAILS } from "../config.mjs";
import { deleteEnvironment } from "../delete.mjs";
import { standInEnvironment } from "../dry.mjs";
import { allowedConfig } from "../guard.mjs";
import { D1, WORKER } from "../names.mjs";
import { createEnvironment, INPUTS, SECRET, STAGING, states, world } from "./create-world.mjs";

test("makes the database, the Worker, then the route, each noted before and after, and a delete undoes it", async () => {
  const w = world();
  const { host } = await createEnvironment(w.io, INPUTS);
  assert.equal(host, "vpnproof-0123456789ab.staging.avarok.net");
  assert.deepEqual(states(w.rows), ["environment made", "d1 intended", "d1 made id", "worker intended", "worker made id", "namespace made id", "namespace made id", "route intended", "route made id"]);
  assert.deepEqual(w.made().map((l) => l.split(" ").slice(0, 7).join(" ").replace(/[0-9a-f]{32}/, "ID").replace(/ [{/-].*/, "")), ["API  POST", "RUN  npx", "RUN  npx", "API  POST"]);
  // Asked for between its two notes, with nothing in between.
  assert.match(w.sent[w.sent.findIndex((l) => /POST \/accounts/.test(l)) - 1] + w.sent[w.sent.findIndex((l) => /POST \/accounts/.test(l)) + 1], /^NOTENOTE$/);
  assert.equal(await deleteEnvironment(w.io), "deleted");
  await createEnvironment(w.io, INPUTS); // and it can be made again, for another night
});

test("no secret is ever printed", async () => {
  const w = world();
  await createEnvironment(w.io, INPUTS);
  assert.ok(!w.sent.join("\n").includes(SECRET));
});

test("stops before making anything when something of ours is there, recorded, or the name is a staging workspace", async () => {
  const cases = {
    "already there": (w) => w.account.worker.push({ id: WORKER, tag: "f".repeat(32) }),
    "already there: d1": (w) => w.account.d1.push({ name: D1, uuid: "f".repeat(32) }),
    "is recorded as up": (w) => standInEnvironment(w.account, w.rows, w.issues),
    "staging does not say": (w) => { w.transport.page = async () => ({ status: 200, text: '{"available":false,"reason":"taken"}' }); },
    "not our whole account": (w) => { w.account.d1.length = 0; },
    "cannot list worker": (w) => { const { request } = w.transport; w.transport.request = async (r) => (r.path.endsWith("/scripts") ? { status: 403, json: { success: false } } : request(r)); },
  };
  for (const [why, change] of Object.entries(cases)) {
    const w = world();
    change(w);
    const notes = w.rows.length;
    await assert.rejects(createEnvironment(w.io, INPUTS), new RegExp(why.replace(": ", ".*")), why);
    assert.deepEqual([w.made(), w.rows.length], [[], notes], why);
  }
  const w = world();
  await assert.rejects(createEnvironment(w.io, { ...INPUTS, salt: "" }), /the salt is 64/);
  assert.deepEqual(w.made(), []);
});

test("a create that fails at any request leaves a record the delete can finish from", async () => {
  for (const [what, breaks] of [["d1", /POST.*d1/], ["migrations", /migrations/], ["deploy", /^deploy/], ["route", /POST.*routes/]]) {
    for (const landed of [false, true]) {
      const w = world();
      const { request, run } = w.transport;
      // Refused outright, or done and then answered with an error.
      w.transport.request = async (r) => {
        if (!breaks.test(`${r.method} ${r.path}`)) return request(r);
        if (landed) await request(r);
        return { status: 500, json: { success: false } };
      };
      w.transport.run = async (a) => {
        if (!breaks.test(a.join(" "))) return run(a);
        if (landed) await run(a);
        throw new Error("wrangler exited 1");
      };
      await assert.rejects(createEnvironment(w.io, INPUTS));
      assert.equal(await deleteEnvironment(w.io), "deleted", `${what} landed=${landed}`);
      assert.deepEqual([w.account.worker.length, w.account.d1.length, w.account.route.length, w.account.namespace.length], [2, 2, 2, 1], `${what} landed=${landed}`);
    }
  }
});

test("the configuration is staging's with the proof's names, and passes the gate", () => {
  const c = proofConfig(STAGING, { host: "h", d1Id: "0".repeat(32), issuedAt: 1 });
  assert.doesNotThrow(() => allowedConfig(c, "0".repeat(32)));
  assert.equal(c.vars.TURN_POOL, "[]");
  assert.ok(!JSON.stringify(c).includes("staging.avarok.net"));
  assert.equal(proofSecrets({ salt: SECRET, verifier: SECRET, seed: SECRET }).TURNSTILE_SECRET, TURNSTILE_ALWAYS_FAILS.secret);
  assert.throws(() => proofConfig({ ...STAGING, vars: { DEPLOYMENT: "production" } }, {}), /not staging's/);
});

test("usage near an allowance refuses, and what cannot be read is unknown, never OK", async () => {
  assert.deepEqual(judgeUsage(undefined).map((u) => u.status), Object.keys(INCLUDED).map(() => "UNKNOWN"));
  const at = (n) => judgeUsage({ "Worker requests": n })[0].status;
  assert.deepEqual([at(0), at(7.9e6), at(8e6), at(NaN)], ["OK", "OK", "NEAR", "UNKNOWN"]);
  const w = world();
  const { request } = w.transport;
  const answer = (requests) => ({ status: 200, json: { data: { viewer: { accounts: [{ workers: [{ sum: { requests } }], objects: [], d1: [] }] } }, errors: null } });
  w.transport.request = async (r) => (r.path === "/graphql" ? answer(9e6) : request(r));
  assert.match((await preflight(w.io.cf, w.io.now())).refusals.join(), /Worker requests is near/);
});

/** The stand-in's plan and usage: readable, with `requests` Worker requests this month. */
function readable(w, requests) {
  const { request } = w.transport;
  w.transport.request = async (r) => {
    if (r.path.endsWith("/subscriptions")) return { status: 200, json: { success: true, result: [{ rate_plan: { public_name: "Workers Paid" } }] } };
    if (r.path === "/graphql") return { status: 200, json: { data: { viewer: { accounts: [{ workers: [{ sum: { requests } }], objects: [], d1: [] }] } } } };
    return request(r);
  };
}

test("an unread plan or usage is said and does not stop a create; a cost that is read does, and so does an unread listing", async () => {
  const unread = world();
  await createEnvironment(unread.io, INPUTS);
  for (const what of [/NOT KNOWN, and going on: the account's plan/, /NOT KNOWN, and going on: Worker requests this month/, /NOT KNOWN, and going on: Durable Object running time/]) assert.match(unread.sent.join("\n"), what);
  const cheap = world();
  readable(cheap, 5);
  await createEnvironment(cheap.io, INPUTS);
  assert.doesNotMatch(cheap.sent.join("\n"), /going on: (the account's plan|Worker requests)/);
  const costly = world();
  readable(costly, 9e6);
  await assert.rejects(createEnvironment(costly.io, INPUTS), /nothing was made: Worker requests is near/);
  const blind = world();
  const { request } = blind.transport;
  blind.transport.request = async (r) => (r.path.includes("/d1/database?") ? { status: 403, json: { success: false } } : request(r));
  await assert.rejects(createEnvironment(blind.io, INPUTS), /nothing was made: the token cannot list d1s/);
  for (const w of [costly, blind]) assert.deepEqual([w.made(), w.rows, w.issues], [[], [], []]);
});

test("the issue is open, and the steps are in the log, before anything is made; each id is added; only the delete closes it", async () => {
  const w = world();
  await createEnvironment(w.io, INPUTS);
  const first = w.sent.findIndex((l) => /POST \/accounts/.test(l));
  assert.ok(w.sent.findIndex((l) => l.startsWith("SAID POST github:/issues")) < first);
  const steps = w.sent.findIndex((l) => l.includes("Remove nothing else"));
  assert.ok(steps >= 0 && steps < first);
  const recorded = w.rows.filter((r) => ["d1", "worker", "route"].includes(r.payload.kind) && r.payload.id);
  assert.equal(recorded.length, 3);
  for (const { payload } of recorded) assert.ok(w.issues[0].body.includes(payload.id), payload.kind);
  assert.equal(w.issues[0].state, "open");
  await deleteEnvironment(w.io);
  assert.equal(w.issues[0].state, "closed");
});

test("an issue still open, with nothing recorded, stops a create", async () => {
  const w = world();
  await w.io.issue.create("left over");
  await assert.rejects(createEnvironment(w.io, INPUTS), /nothing was made: issue #1 says/);
  assert.deepEqual([w.made(), w.rows], [[], []]);
});

test("the upload is refused when the record holds another database than the configuration", async () => {
  const w = world();
  const { read } = w.io.record;
  w.io.record.read = async () => (await read()).map((e) => (e.kind === "d1" && e.id ? { ...e, id: "f".repeat(32) } : e));
  await assert.rejects(createEnvironment(w.io, INPUTS), /not the one recorded as made/);
  assert.ok(!w.made().some((l) => l.startsWith("RUN")));
});

test("in GitHub's log the seed is masked, and elsewhere it is not written at all", async () => {
  const write = process.stdout.write, before = process.env.GITHUB_ACTIONS;
  for (const [actions, want] of [["true", [`::add-mask::${SECRET}\n`]], [undefined, []]]) {
    const out = [];
    if (actions) process.env.GITHUB_ACTIONS = actions; else delete process.env.GITHUB_ACTIONS;
    process.stdout.write = (t, ...rest) => (String(t).includes(SECRET) ? (out.push(t), true) : write.call(process.stdout, t, ...rest));
    try { await createEnvironment(world().io, INPUTS); } finally { process.stdout.write = write; }
    assert.deepEqual(out, want);
  }
  if (before === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = before;
});

test("a real delete before anything was ever made only looks: no note, no issue, nothing sent to change anything", async () => {
  const w = world();
  assert.equal(await deleteEnvironment(w.io), "nothing");
  assert.match(w.sent.at(-1), /nothing to do/);
  assert.deepEqual([w.rows, w.issues, w.made()], [[], [], []]);
  assert.ok(w.sent.slice(0, -1).every((l) => /^(API|SAID) +GET /.test(l)), w.sent.join("\n"));
});

test("profiles that are not master's stop a create before it asks for anything", async () => {
  const w = world();
  await assert.rejects(createEnvironment(w.io, INPUTS, () => { throw new Error("nothing was made: not the same as on master"); }), /not the same as on master/);
  assert.deepEqual([w.sent, w.rows, w.issues], [[], [], []]);
});
