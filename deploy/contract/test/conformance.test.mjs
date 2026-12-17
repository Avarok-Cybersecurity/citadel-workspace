/**
 * The conformance suite discriminates: a description derived from the contract (an adapter that
 * does exactly what the contract says) passes every check, and each one-thing-wrong copy of it
 * fails the check that names that thing. The Cloudflare adapter's own run of the suite is
 * deploy/adapters/cloudflare/test/conformance.test.mjs.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { conformance } from "../conformance.mjs";
import { CONTRACT, CONTRACT_SCHEMA } from "../contract.mjs";
import { environmentNames, environmentOf } from "../rules.mjs";

function ideal() {
  const environments = Object.fromEntries(environmentNames(CONTRACT).map((name) => {
    const e = environmentOf(CONTRACT, name);
    const hosts = [e.apex, `*.${e.apex}`];
    return [name, {
      compute: e.compute, label: e.label, hosts, controlDb: e.controlDb, controlHost: e.apex, publicOrigin: e.origin,
      allowedOrigins: [e.origin], botCheckHostnames: [e.apex], requiredSecrets: e.requiredSecrets, paymentSettings: e.billing ? ["PORTAL"] : [],
      ciEnvironment: name, agent: { origin: e.agent.origin, tenantHostSuffix: e.agent.tenantHostSuffix, dataDir: e.agent.data_dir },
      infra: { dnsHosts: hosts, tlsHosts: hosts, botCheckHostnames: ["localhost", e.apex], controlDb: e.controlDb, ciEnvironment: name },
      values: [e.compute, e.apex, e.origin, e.controlDb, ...hosts],
    }];
  }));
  return {
    environments,
    pipeline: {
      builders: ["ci:build"],
      deployers: [
        { env: "staging", source: "main-head", pointer: null, trigger: "dispatch", builds: false, verifiesDigest: true },
        { env: "production", source: "pointer", pointer: "deploy/environments/production.json", trigger: "change:deploy/environments/production.json", builds: false, verifiesDigest: true },
      ],
      promotionGates: [{ pointer: "deploy/environments/production.json", verifier: "staging", onPullRequest: true }],
      pointerWriters: [],
    },
    migrations: [{ name: "0001.sql", text: "CREATE TABLE t (x TEXT);" }],
    handWrittenSmoke: [],
  };
}

const failing = (d) => Object.entries(conformance(CONTRACT, CONTRACT_SCHEMA, d)).filter(([, p]) => p.length).map(([k]) => k);
function only(check, edit) {
  const d = ideal();
  edit(d);
  assert.deepEqual(failing(d), [check]);
}

test("an adapter that does what the contract says passes every check", () => {
  assert.deepEqual(failing(ideal()), []);
});

test("every contract environment needs the adapter's configuration for each resource", () => {
  for (const edit of [(d) => delete d.environments.staging.infra.tlsHosts, (d) => delete d.environments.staging]) {
    const d = ideal();
    edit(d);
    assert.ok(failing(d).includes("every-environment-has-adapter-config"));
  }
});

test("nothing in the adapter's configuration falls outside the contract", () => {
  only("nothing-outside-the-contract", (d) => d.environments.staging.hosts.push("extra.avarok.net"));
  only("nothing-outside-the-contract", (d) => (d.environments.staging.requiredSecrets = ["TURNSTILE_SECRET"]));
  only("nothing-outside-the-contract", (d) => (d.environments.production.agent.dataDir = ".citadel"));
  only("nothing-outside-the-contract", (d) => (d.environments.preview = d.environments.staging));
  only("nothing-outside-the-contract", (d) => (d.environments.staging.infra.botCheckHostnames = ["localhost"]));
});

test("build once: one builder, and no deploy builds", () => {
  only("invariant:build-once", (d) => d.pipeline.builders.push("ci:another-build"));
  only("invariant:build-once", (d) => (d.pipeline.deployers[0].builds = true));
});

test("digest addressed: every deploy verifies the artifact's digest", () => {
  only("invariant:digest-addressed", (d) => (d.pipeline.deployers[1].verifiesDigest = false));
});

test("each environment runs its source: one deployer, of the right kind, triggered by its pointer", () => {
  only("invariant:runs-its-pointer", (d) => (d.pipeline.deployers[1].source = "main-head"));
  only("invariant:runs-its-pointer", (d) => (d.pipeline.deployers[1].trigger = "dispatch"));
  only("invariant:runs-its-pointer", (d) => d.pipeline.deployers.push({ ...d.pipeline.deployers[0] }));
});

test("a pointer moves only through a pull-request gate requiring its verifier", () => {
  only("invariant:verified-before-promotion", (d) => (d.pipeline.promotionGates = []));
  only("invariant:verified-before-promotion", (d) => (d.pipeline.promotionGates[0].verifier = "production"));
});

test("rollback is a revert: nothing in CI writes a pointer", () => {
  only("invariant:rollback-is-a-revert", (d) => d.pipeline.pointerWriters.push("deploy.yml:plan"));
});

test("expand/contract: an unannotated contraction fails conformance", () => {
  only("invariant:expand-contract", (d) => d.migrations.push({ name: "0002.sql", text: "DROP TABLE t;" }));
});

test("no payments without billing, and no environment names another's values", () => {
  only("invariant:no-payments-without-billing", (d) => d.environments.staging.paymentSettings.push("PORTAL"));
  only("invariant:no-cross-env-fallback", (d) => d.environments.staging.values.push("wss://citadel-control"));
  // A longer name containing another environment's is not that name.
  const d = ideal();
  d.environments.production.values.push("citadel-tenant-stagingly");
  assert.deepEqual(failing(d), []);
});

test("smoke obligations are derived, never hand-written", () => {
  only("smoke-is-derived", (d) => d.handWrittenSmoke.push("deploy.yml:verify"));
});
