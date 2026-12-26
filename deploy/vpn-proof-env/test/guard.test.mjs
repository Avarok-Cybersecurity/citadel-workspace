/** The gate: production's and staging's real names, no name, no target and any other request are refused. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { allowedCommand, allowedConfig, allowedRequest, requireTarget } from "../guard.mjs";
import { cloudflare } from "../cloudflare.mjs";
import { ACCOUNT_ID, D1, hostOf, isOurs, labelOf, OTHER_D1_IDS, OTHERS, routeOf, TARGET, WORKER } from "../names.mjs";

const ID = "0".repeat(32);
const A = `/accounts/${ACCOUNT_ID}`;
const route = routeOf(hostOf(labelOf("0123456789ab")));
const OURS = [
  { method: "POST", path: `${A}/d1/database`, body: { name: D1 } },
  { method: "DELETE", path: `${A}/d1/database/${ID}`, about: { kind: "d1", name: D1, id: ID } },
  { method: "POST", path: `/zones/${ID}/workers/routes`, body: { pattern: route, script: WORKER } },
  { method: "DELETE", path: `/zones/${ID}/workers/routes/${ID}`, about: { kind: "route", name: route, id: ID } },
  { method: "PUT", path: `${A}/workers/scripts/${WORKER}`, body: { stub: true } },
  { method: "DELETE", path: `${A}/workers/scripts/${WORKER}?force=true` },
];
const DB = "00000000-0000-4000-8000-000000000001";
const config = () => ({
  name: WORKER, account_id: ACCOUNT_ID, workers_dev: false, preview_urls: false, vars: { DEPLOYMENT: "staging" },
  durable_objects: { bindings: [{ name: "WORKSPACE_V2", class_name: "WorkspaceServerV2" }] },
  d1_databases: [{ binding: "CONTROL_DB", database_name: D1, database_id: DB }],
});

test("the names production and staging really have are the ones refused", () => {
  const toml = readFileSync(new URL("../../tenant-worker/wrangler.toml", import.meta.url), "utf8");
  for (const name of [...OTHERS.worker, ...OTHERS.d1, ...OTHERS.route]) assert.ok(toml.includes(`"${name}"`), `${name} is not in wrangler.toml any more`);
  assert.ok(toml.includes(`account_id = "${ACCOUNT_ID}"`));
  for (const [kind, names] of Object.entries(OTHERS)) for (const n of [...names, "", undefined, `${n0(kind)}x`]) assert.equal(isOurs(kind, n), false, `${kind} ${n}`);
});
const n0 = (kind) => ({ worker: WORKER, d1: D1, route, namespace: `${WORKER}_PairingShard` })[kind];

test("only this environment's own requests pass, and only with the target said", () => {
  for (const r of OURS) {
    assert.doesNotThrow(() => allowedRequest(TARGET, r));
    for (const target of [undefined, "", "production", "staging", "VPN-PROOF"]) assert.throws(() => allowedRequest(target, r), /--target vpn-proof is required/);
  }
  assert.throws(() => requireTarget(undefined), /there is no default/);
});

test("the same requests with any other name are refused", () => {
  const other = [
    ...[...OTHERS.d1, "", undefined].flatMap((name) => [{ ...OURS[0], body: { name } }, { ...OURS[1], about: { kind: "d1", name, id: ID } }]),
    ...[...OTHERS.route, "staging.avarok.net/*", "", undefined, "*", "vpnproof-0123456789ab.work.avarok.net/*", `${route}*`, "a.vpnproof-0123456789ab.staging.avarok.net/*"].flatMap((pattern) => [
      { ...OURS[2], body: { pattern, script: WORKER } }, { ...OURS[3], about: { kind: "route", name: pattern, id: ID } }]),
    ...[...OTHERS.worker, "", undefined].map((script) => ({ ...OURS[2], body: { pattern: route, script } })),
    ...[...OTHERS.worker, "", `${WORKER}-2`].flatMap((n) => [{ ...OURS[4], path: `${A}/workers/scripts/${n}` }, { ...OURS[5], path: `${A}/workers/scripts/${n}?force=true` }]),
    // An id other than the one judged; no word of what it is; a real upload; another account.
    { ...OURS[1], about: { kind: "d1", name: D1, id: "1".repeat(32) } }, { ...OURS[1], about: undefined }, { ...OURS[3], about: undefined },
    { ...OURS[4], body: { metadata: {} } }, { ...OURS[0], path: "/accounts/other/d1/database" },
    { method: "DELETE", path: `${A}/d1/database/` }, { method: "PATCH", path: `${A}/workers/scripts/${WORKER}` },
    { method: "GET", path: `${A}/workers/scripts/${WORKER}/secrets` }, { method: "POST", path: `/zones/${ID}/dns_records`, body: {} },
    { method: "POST", path: "/graphql", body: { query: "mutation { x }" } }, { method: "POST", path: "/graphql", body: { query: "query A { a } mutation B { b }" } },
  ];
  for (const r of other) assert.throws(() => allowedRequest(TARGET, r), /is not one of the VPN proof environment's requests/, JSON.stringify(r));
});

test("only the proof's own configuration may be deployed", () => {
  assert.doesNotThrow(() => allowedConfig(config(), DB));
  const bad = [
    { name: "citadel-tenant" }, { name: "citadel-tenant-staging" }, { name: "" }, { name: undefined }, { account_id: "other" },
    { env: { production: {} } }, { env: {} }, { vars: { DEPLOYMENT: "production" } }, { vars: {} }, { routes: [] }, { route: "x" },
    { workers_dev: true }, { workers_dev: undefined }, { preview_urls: true }, { preview_urls: undefined },
    { r2_buckets: [] }, { kv_namespaces: [] }, { services: [] }, { build: { command: "x" } }, { unsafe: {} }, { queues: {} }, { triggers: { crons: [] } }, { d1_databases: [] },
    { d1_databases: [{ database_name: "citadel-control", database_id: ID }] }, { d1_databases: [{ database_name: D1, database_id: "" }] },
    { durable_objects: { bindings: [{ name: "W", class_name: "WorkspaceServerV2", script_name: "citadel-tenant" }] } },
  ];
  for (const change of bad) assert.throws(() => allowedConfig({ ...config(), ...change }, DB), /refused: the wrangler configuration/, JSON.stringify(change));
});

test("only the two commands pass, each naming the checked configuration", () => {
  const checked = { file: "/x/w.json", config: config(), d1Id: DB };
  const migrate = ["d1", "migrations", "apply", D1, "--remote", "--config", "/x/w.json"];
  const deploy = ["deploy", "--config", "/x/w.json", "--secrets-file", "/x/s.json"];
  for (const a of [migrate, deploy]) assert.doesNotThrow(() => allowedCommand(TARGET, a, checked));
  for (const a of [
    ["deploy"], ["deploy", "--env", ""], deploy.slice(0, 3), [...deploy, "--env", "production"], ["deploy", "--config", "/y/wrangler.toml", "--secrets-file", "s"],
    ["delete"], migrate.slice(0, 5), migrate.with(3, "citadel-control"), migrate.with(3, ""), ["secret", "put", "X"],
  ]) assert.throws(() => allowedCommand(TARGET, a, checked), /is not one of/, a.join(" "));
  assert.throws(() => allowedCommand("staging", deploy, checked), /--target/);
  assert.throws(() => allowedCommand(TARGET, deploy, { ...checked, config: { ...config(), name: "citadel-tenant" } }), /names the Worker/);
});

test("the database bound is the one just recorded, and never production's or staging's by its id", () => {
  const toml = readFileSync(new URL("../../tenant-worker/wrangler.toml", import.meta.url), "utf8");
  const theirs = [...toml.matchAll(/database_id = "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...OTHER_D1_IDS].sort(), theirs.sort(), "the profiles say what wrangler.toml deploys");
  assert.equal(theirs.length, 2);
  const bound = (database_id) => ({ ...config(), d1_databases: [{ database_name: D1, database_id }] });
  // Under our own name, and even if it were what was recorded.
  for (const id of theirs) assert.throws(() => allowedConfig(bound(id), id), /production's or staging's database/);
  for (const recorded of [undefined, null, "", ID]) assert.throws(() => allowedConfig(config(), recorded), /not the one recorded as made/);
});

test("every request and command passes the gate before anything leaves", async () => {
  const left = [];
  const transport = { request: async (r) => { left.push(r); return { status: 200, json: { success: true, result: [] } }; }, run: async (a) => { left.push(a); } };
  await assert.rejects(cloudflare("staging", transport).lists.worker(), /--target/);
  const cf = cloudflare(TARGET, transport);
  await assert.rejects(cf.createD1("citadel-control"), /refused/);
  await assert.rejects(cf.wrangler(["deploy"], { file: "/x", config: config(), d1Id: DB }), /refused/);
  assert.deepEqual(left, []);
});
