/**
 * The contract validates, and every rule refuses the contract that breaks it: each case below is
 * the committed contract with one thing wrong.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONTRACT, CONTRACT_SCHEMA } from "../contract.mjs";
import { contractProblems, environmentOf, INVARIANT_IDS, pointerEnvironments } from "../rules.mjs";
import { schemaProblems } from "../schema.mjs";
import { SMOKE_IDS } from "../smoke.mjs";
import { environmentFromProfile } from "../environments.mjs";
import { INVARIANT_CHECK_IDS } from "../conformance.mjs";

const problems = (c) => contractProblems(c, CONTRACT_SCHEMA, SMOKE_IDS);
const broken = (edit) => {
  const c = structuredClone(CONTRACT);
  edit(c);
  return problems(c).join("\n");
};

test("the committed contract validates", () => {
  assert.deepEqual(problems(CONTRACT), []);
});

test("every invariant the contract states has a conformance check, and no check is unstated", () => {
  assert.deepEqual([...INVARIANT_CHECK_IDS].sort(), [...INVARIANT_IDS].sort());
});

test("the shape is enforced: unknown keys, missing fields and wrong types are refused", () => {
  assert.match(broken((c) => (c.environments.staging.region = "eu")), /region is not allowed/);
  assert.match(broken((c) => delete c.environments.production.billing), /billing is required/);
  assert.match(broken((c) => (c.environments.staging.indexed = "no")), /indexed: is not boolean/);
  assert.match(broken((c) => (c.environments.staging.apex = "Staging.avarok.net")), /does not match/);
  assert.match(broken((c) => (c.environments.staging.secrets[0].role = "misc")), /role "misc", which no contract port gives/);
  assert.match(broken((c) => delete c.ports), /ports is required/);
});

test("a schema keyword the validator does not implement fails loudly instead of being ignored", () => {
  assert.throws(() => schemaProblems({}, { type: "object", uniqueItems: true }), /uniqueItems is not supported/);
});

test("staging takes no payments: a payments secret on an environment without billing is refused", () => {
  assert.match(broken((c) => c.environments.staging.secrets.push({ name: "STRIPE_SECRET_KEY", role: "payments", required: true })), /takes no payments/);
  assert.match(broken((c) => (c.environments.production.secrets = c.environments.production.secrets.filter((s) => s.role !== "payments"))), /bills, so requires a payments secret/);
});

test("no environment shares, or falls under, another's hosts, compute, database or agent directory", () => {
  assert.match(broken((c) => (c.environments.staging.apex = "work.avarok.net")), /share the apex/);
  assert.match(broken((c) => (c.environments.staging.apex = "staging.work.avarok.net")), /is a tenant host of production/);
  assert.match(broken((c) => (c.environments.staging.compute = "citadel-tenant")), /share the compute/);
  assert.match(broken((c) => (c.environments.staging.data_stores.control_db = "citadel-control")), /share the control database/);
  assert.match(broken((c) => (c.environments.staging.agent.data_dir = ".citadel-agent")), /share the agent data directory/);
});

test("a label is its environment's name", () => {
  assert.match(broken((c) => (c.environments.staging.label = "preview")), /its label is its name/);
});

test("a pointer names its own file and an environment that deploys main's head as its verifier", () => {
  assert.match(broken((c) => (c.environments.production.source.pointer = "deploy/environments/prod.json")), /its pointer is deploy\/environments\/production\.json/);
  assert.match(broken((c) => (c.environments.production.source.verified_by = "production")), /is not another environment/);
  assert.match(broken((c) => delete c.environments.production.source.verified_by), /names its pointer file and the environment that verifies it/);
  assert.match(broken((c) => (c.environments.staging.source = { kind: "pointer", pointer: "deploy/environments/staging.json", verified_by: "production" })), /deploys main's head|one deploys main's head/);
  assert.match(broken((c) => (c.environments.staging.source.pointer = "deploy/environments/staging.json")), /names no pointer/);
});

test("a released agent ships only with a promoted pointer", () => {
  assert.match(broken((c) => (c.environments.staging.agent.distribution = "release")), /released agent ships only with a promoted pointer/);
});

test("invariants, resources and smoke obligations are exactly the enforced ones", () => {
  assert.match(broken((c) => c.invariants.push({ id: "always-green", rule: "nothing ever fails in production" })), /always-green is stated but nothing enforces it/);
  assert.match(broken((c) => (c.invariants = c.invariants.filter((i) => i.id !== "build-once"))), /build-once is enforced but not stated/);
  assert.match(broken((c) => (c.smoke = c.smoke.filter((s) => s.id !== "robots"))), /smoke: robots is enforced but not stated/);
  assert.match(broken((c) => c.resources.push({ id: "compute", needs: "a second runtime, stated twice" })), /compute is stated twice/);
});

test("an environment's derived values come from its apex, and an unknown name is refused", () => {
  const s = environmentOf(CONTRACT, "staging");
  assert.equal(s.origin, "https://staging.avarok.net");
  assert.equal(s.tenantHost("acme"), "acme.staging.avarok.net");
  assert.equal(s.agent.tenantHostSuffix, ".staging.avarok.net");
  assert.deepEqual(s.paymentSecrets, []);
  assert.deepEqual(environmentOf(CONTRACT, "production").requiredSecrets, ["TURNSTILE_SECRET", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "CITADEL_SUPPORT_MLDSA_PUBLIC_KEY"]);
  assert.throws(() => environmentOf(CONTRACT, "prod"), /no environment "prod".*there is no default/);
  assert.throws(() => environmentOf(CONTRACT, "hasOwnProperty"), /no environment/);
  assert.deepEqual(pointerEnvironments(CONTRACT), ["production"]);
});

test("environments come only from the profiles' renders, and a render that lacks a field or names an unknown port is refused", () => {
  const rendered = { ...structuredClone(CONTRACT.environments.staging), secrets: { "human-check": ["TURNSTILE_SECRET"], relay: [{ name: "TURN_KEY_ID", required: false }] } };
  assert.deepEqual(environmentFromProfile("staging", rendered, CONTRACT.ports).secrets, [
    { name: "TURNSTILE_SECRET", role: "bot-check", required: true },
    { name: "TURN_KEY_ID", role: "relay", required: false },
  ]);
  const { compute: _, ...noCompute } = rendered;
  assert.throws(() => environmentFromProfile("staging", noCompute, CONTRACT.ports), /compute not rendered/);
  assert.throws(() => environmentFromProfile("staging", { ...rendered, secrets: { mystery: ["X"] } }, CONTRACT.ports), /no contract port gives secrets of mystery a role/);
});
