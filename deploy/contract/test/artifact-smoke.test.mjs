/**
 * An artifact's digest names exactly its files, and the smoke obligations are derived from the
 * contract: each environment's values, never a hand-written host or tag.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { assertArtifact, digestOf, manifestOf, recordOf } from "../artifact.mjs";
import { CONTRACT } from "../contract.mjs";
import { environmentOf } from "../rules.mjs";
import { judge, runSmoke, smokeObligations } from "../smoke.mjs";

const h = (c) => c.repeat(64);
const FILES = [{ path: "ui-dist/index.html", sha256: h("a") }, { path: "bundle/worker.js", sha256: h("b") }];
const SHA = "c".repeat(40);

test("the digest is the manifest's, whatever order the files are listed in", () => {
  assert.equal(digestOf(FILES), digestOf([...FILES].reverse()));
  assert.equal(manifestOf(FILES), `${h("b")}  bundle/worker.js\n${h("a")}  ui-dist/index.html\n`);
  assert.notEqual(digestOf(FILES), digestOf([FILES[0]]));
  assert.notEqual(digestOf(FILES), digestOf([FILES[0], { ...FILES[1], sha256: h("d") }]));
});

test("a manifest refuses paths outside the artifact, duplicates, the record itself and an empty tree", () => {
  for (const path of ["/etc/passwd", "../x", "a//b", "a/./b", "a\\b", ""]) {
    assert.throws(() => manifestOf([{ path, sha256: h("a") }]), /not a relative path/, path);
  }
  assert.throws(() => manifestOf([FILES[0], FILES[0]]), /listed twice/);
  assert.throws(() => manifestOf([{ path: "artifact.json", sha256: h("a") }]), /records the digest/);
  assert.throws(() => manifestOf([]), /holds no files/);
});

test("an artifact is accepted only as built, from its commit, with the digest the pointer names", () => {
  const record = recordOf({ sha: SHA, entries: FILES });
  assert.equal(assertArtifact({ record, entries: FILES, sha: SHA, expected: record.digest }), record.digest);
  assert.equal(assertArtifact({ record, entries: FILES, sha: SHA, expected: null }), record.digest);
  assert.throws(() => assertArtifact({ record, entries: FILES, sha: "d".repeat(40), expected: null }), /built from c{40}/);
  assert.throws(() => assertArtifact({ record, entries: [FILES[0]], sha: SHA, expected: null }), /its files digest to/);
  assert.throws(() => assertArtifact({ record, entries: FILES, sha: SHA, expected: `sha256:${h("e")}` }), /not the sha256:e+ the pointer names/);
});

const ADAPTER = { botCheckScriptOrigin: "https://challenges.example" };
const VERSION = { entry: "/assets/index-x.js", seq: 1 };
const obligations = (name) => smokeObligations(environmentOf(CONTRACT, name), ADAPTER, { versionJson: VERSION });

test("staging's obligations are staging's values: its tags, no billing, robots disallowed, its tenant host", () => {
  const o = obligations("staging");
  const page = o.find((x) => x.id === "page-describes-its-deployment");
  assert.equal(page.url, "https://staging.avarok.net/create");
  assert.deepEqual(page.expect.bodyIncludes, [
    'name="citadel-control-plane" content="/api"', 'name="citadel-deployment" content="staging"',
    'name="citadel-billing" content="disabled"', 'name="citadel-tenant-domain" content="staging.avarok.net"',
  ]);
  assert.deepEqual(o.find((x) => x.id === "robots"), { id: "robots", url: "https://staging.avarok.net/robots.txt", expect: { status: 200, bodyIncludes: ["Disallow: /"], headerIncludes: { "x-robots-tag": "noindex" } } });
  assert.equal(o.find((x) => x.id === "tenant-host-426").url, "https://smoke-probe.staging.avarok.net/");
  assert.equal(JSON.stringify(o).includes("work.avarok.net"), false, "nothing of production's");
});

test("production's page bills, is indexed, and nothing is staging's", () => {
  const o = obligations("production");
  assert.ok(o.find((x) => x.id === "page-describes-its-deployment").expect.bodyIncludes.includes('name="citadel-billing" content="enabled"'));
  assert.deepEqual(o.find((x) => x.id === "robots").expect.headerExcludes, { "x-robots-tag": "noindex" });
  assert.equal(o.find((x) => x.id === "serves-its-artifact").expect.jsonEquals, VERSION);
  assert.equal(o.find((x) => x.id === "bot-check-allowed").expect.headerIncludes["content-security-policy"], ADAPTER.botCheckScriptOrigin);
  assert.equal(JSON.stringify(o).includes("staging"), false);
});

test("obligations need the adapter's bot-check origin and the artifact's version.json", () => {
  const env = environmentOf(CONTRACT, "staging");
  assert.throws(() => smokeObligations(env, {}, { versionJson: VERSION }), /bot-check script origin/);
  assert.throws(() => smokeObligations(env, ADAPTER, { versionJson: null }), /no version\.json/);
});

const answer = (status, body, headers = {}) => ({ status, body, header: (n) => headers[n] ?? null });

test("judge names every way an answer misses", () => {
  const expect = { status: 200, bodyIncludes: ["A"], headerIncludes: { csp: "x" }, headerExcludes: { robots: "noindex" } };
  assert.deepEqual(judge(expect, answer(200, "A", { csp: "x y", robots: "all" })), []);
  assert.deepEqual(judge(expect, answer(503, "B", { robots: "NOINDEX" })), ["answered 503, not 200", "the body lacks A", "csp lacks x", "robots carries noindex"]);
  assert.deepEqual(judge({ status: 200, jsonEquals: { b: { d: 1, c: 2 }, a: 1 } }, answer(200, '{"a":1,"b":{"c":2,"d":1}}')), []);
  assert.equal(judge({ status: 200, jsonEquals: { a: 1 } }, answer(200, "not json")).length, 1);
});

test("a failing obligation is asked again up to its attempts, then reported", async () => {
  let calls = 0;
  const flaky = async () => answer(++calls < 3 ? 522 : 426, "");
  const sleeps = [];
  const ok = await runSmoke([{ id: "x", url: "u", expect: { status: 426 } }], { fetch: flaky, sleep: async (ms) => sleeps.push(ms), attempts: 5, delayMs: 7 });
  assert.deepEqual([ok, calls, sleeps], [[], 3, [7, 7]]);
  const failed = await runSmoke([{ id: "x", url: "u", expect: { status: 426 } }], { fetch: async () => answer(200, ""), sleep: async () => {}, attempts: 2, delayMs: 0 });
  assert.deepEqual(failed, [{ id: "x", url: "u", problems: ["answered 200, not 426"] }]);
  await assert.rejects(runSmoke([], { fetch: flaky, sleep: async () => {}, attempts: 0, delayMs: 0 }), /attempts and delayMs are required/);
});
