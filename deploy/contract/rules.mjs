/**
 * The contract's rules beyond its shape, and what every adapter reads from it. Pure: the contract
 * is passed in (contract.mjs loads and validates the committed one).
 *
 * Everything an environment's values imply is DERIVED here, never stated twice in the contract:
 * the tenant-host pattern is `<slug>.<apex>`, the public origin and the agent's allowed origin are
 * `https://<apex>`, the agent's tenant suffix is `.<apex>`, and the bot check's hostname is the apex.
 */
import { schemaProblems } from "./schema.mjs";

/** The resource kinds every environment needs; an adapter provides each (README "Resources"). */
export const RESOURCE_IDS = Object.freeze(["compute", "control-db", "dns-apex", "dns-wildcard", "tls", "bot-check", "secret-store", "ci-environment"]);
/** The invariants conformance.mjs enforces, one check each. */
export const INVARIANT_IDS = Object.freeze([
  "build-once", "digest-addressed", "runs-its-pointer", "verified-before-promotion",
  "rollback-is-a-revert", "expand-contract", "no-payments-without-billing", "no-cross-env-fallback",
]);

const ids = (list) => list.map((x) => x.id);
function sameSet(what, stated, known) {
  const missing = known.filter((id) => !stated.includes(id)).map((id) => `${what}: ${id} is enforced but not stated in the contract`);
  const unknown = stated.filter((id) => !known.includes(id)).map((id) => `${what}: ${id} is stated but nothing enforces it`);
  const dupes = stated.filter((id, i) => stated.indexOf(id) !== i).map((id) => `${what}: ${id} is stated twice`);
  return [...missing, ...unknown, ...dupes];
}

function unique(envs, what, pick) {
  const seen = new Map();
  const problems = [];
  for (const [name, env] of envs) {
    const value = pick(env);
    if (seen.has(value)) problems.push(`environments: ${name} and ${seen.get(value)} share the ${what} ${JSON.stringify(value)}`);
    else seen.set(value, name);
  }
  return problems;
}

function sourceProblems(name, env, all) {
  const { kind, pointer, verified_by: by } = env.source;
  if (kind === "main-head") return pointer || by ? [`${name}: a main-head source names no pointer and no verifier`] : [];
  if (!pointer || !by) return [`${name}: a pointer source names its pointer file and the environment that verifies it`];
  if (pointer !== `deploy/environments/${name}.json`) return [`${name}: its pointer is deploy/environments/${name}.json, not ${pointer}`];
  if (!Object.hasOwn(all, by) || by === name) return [`${name}: verified_by ${JSON.stringify(by)} is not another environment`];
  if (all[by].source.kind !== "main-head") return [`${name}: verified_by ${by} must deploy main's head, so every pointer names a commit it ran`];
  return [];
}

function environmentProblems(name, env, all, roles) {
  const problems = [];
  for (const s of env.secrets.filter((s) => !roles.includes(s.role))) problems.push(`${name}: secret ${s.name} has role ${JSON.stringify(s.role)}, which no contract port gives`);
  if (env.label !== name) problems.push(`${name}: its label is its name, not ${JSON.stringify(env.label)}`);
  for (const [other, o] of Object.entries(all)) {
    if (other !== name && env.apex.endsWith(`.${o.apex}`)) problems.push(`${name}: its apex ${env.apex} is a tenant host of ${other}`);
  }
  const names = env.secrets.map((s) => s.name);
  for (const n of names.filter((n, i) => names.indexOf(n) !== i)) problems.push(`${name}: secret ${n} is listed twice`);
  const payments = env.secrets.filter((s) => s.role === "payments");
  if (!env.billing && payments.length) problems.push(`${name}: takes no payments, so holds no payments secret (${payments.map((s) => s.name).join(", ")})`);
  if (env.billing && !payments.some((s) => s.required)) problems.push(`${name}: bills, so requires a payments secret`);
  if (env.agent.distribution === "release" && env.source.kind !== "pointer") problems.push(`${name}: a released agent ships only with a promoted pointer`);
  return [...problems, ...sourceProblems(name, env, all)];
}

/** Every way `contract` breaks `schema` or the rules; empty when it holds. */
export function contractProblems(contract, schema, smokeIds) {
  const shape = schemaProblems(contract, schema);
  if (shape.length) return shape;
  const envs = Object.entries(contract.environments);
  if (!envs.some(([, e]) => e.source.kind === "main-head")) return ["environments: one deploys main's head, or nothing deploys at all"];
  return [
    ...sameSet("resources", ids(contract.resources), RESOURCE_IDS),
    ...sameSet("invariants", ids(contract.invariants), INVARIANT_IDS),
    ...sameSet("smoke", ids(contract.smoke), smokeIds),
    ...unique(envs, "apex", (e) => e.apex),
    ...unique(envs, "compute", (e) => e.compute),
    ...unique(envs, "control database", (e) => e.data_stores.control_db),
    ...unique(envs, "agent data directory", (e) => e.agent.data_dir),
    ...envs.flatMap(([name, env]) => environmentProblems(name, env, contract.environments, contract.ports.flatMap((p) => p.secret_role ?? []))),
  ];
}

/** The environment `name` as adapters read it: its stated values and everything they imply. */
export function environmentOf(contract, name) {
  if (!Object.hasOwn(contract.environments, name ?? "")) {
    throw new Error(`no environment ${JSON.stringify(name)}; the contract has ${Object.keys(contract.environments).join(", ")}; there is no default`);
  }
  const env = contract.environments[name];
  const origin = `https://${env.apex}`;
  return Object.freeze({
    name,
    label: env.label,
    apex: env.apex,
    origin,
    tenantHostPattern: `<slug>.${env.apex}`,
    tenantHost: (slug) => `${slug}.${env.apex}`,
    botCheckHostname: env.apex,
    billing: env.billing,
    indexed: env.indexed,
    source: env.source,
    compute: env.compute,
    controlDb: env.data_stores.control_db,
    agent: { ...env.agent, origin, tenantHostSuffix: `.${env.apex}` },
    requiredSecrets: env.secrets.filter((s) => s.required).map((s) => s.name),
    optionalSecrets: env.secrets.filter((s) => !s.required).map((s) => s.name),
    paymentSecrets: env.secrets.filter((s) => s.role === "payments").map((s) => s.name),
    ciEnvironment: name,
  });
}

export const environmentNames = (contract) => Object.keys(contract.environments);

/** Environments whose source is a pointer file: the ones a promotion moves. */
export const pointerEnvironments = (contract) => environmentNames(contract).filter((n) => contract.environments[n].source.kind === "pointer");
