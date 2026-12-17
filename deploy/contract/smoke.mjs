/**
 * What every deployed environment must answer, DERIVED from the contract: no obligation's URL or
 * expected value is written by hand. contract.json names each obligation (its `smoke` list) and
 * rules.mjs refuses a contract whose list differs from SMOKE_IDS, so neither side can drift.
 *
 * Pure. `runSmoke` takes its fetch and its sleep, so the adapter owns the network (SBIO).
 */

/** The page path whose meta tags describe the deployment, and the control plane it names. */
const PAGE_PATH = "/create";
const CONTROL_PLANE_PATH = "/api";
/** A tenant host nobody holds: a plain request to any tenant host is answered 426. */
const PROBE_SLUG = "smoke-probe";

const meta = (name, content) => `name="${name}" content="${content}"`;

const DERIVE = {
  "page-describes-its-deployment": (env) => [{
    url: `${env.origin}${PAGE_PATH}`,
    expect: {
      status: 200,
      bodyIncludes: [
        meta("citadel-control-plane", CONTROL_PLANE_PATH),
        meta("citadel-deployment", env.label),
        meta("citadel-billing", env.billing ? "enabled" : "disabled"),
        meta("citadel-tenant-domain", env.apex),
      ],
    },
  }],
  "bot-check-allowed": (env, adapter) => [{
    url: `${env.origin}/`,
    expect: { status: 200, headerIncludes: { "content-security-policy": adapter.botCheckScriptOrigin } },
  }],
  "tenant-host-426": (env) => [{ url: `https://${env.tenantHost(PROBE_SLUG)}/`, expect: { status: 426 } }],
  robots: (env) => env.indexed
    ? [{ url: `${env.origin}/`, expect: { status: 200, headerExcludes: { "x-robots-tag": "noindex" } } }]
    : [{ url: `${env.origin}/robots.txt`, expect: { status: 200, bodyIncludes: ["Disallow: /"], headerIncludes: { "x-robots-tag": "noindex" } } }],
  "serves-its-artifact": (env, _adapter, artifact) => [{
    url: `${env.origin}/version.json`,
    expect: { status: 200, jsonEquals: artifact.versionJson },
  }],
};

export const SMOKE_IDS = Object.freeze(Object.keys(DERIVE));

/**
 * The checks for `env` (rules.mjs environmentOf), given what only the adapter knows
 * (`botCheckScriptOrigin`) and what only the artifact knows (`versionJson`).
 */
export function smokeObligations(env, adapter, artifact) {
  if (typeof adapter?.botCheckScriptOrigin !== "string" || !/^https:\/\/[a-z0-9.-]+$/.test(adapter.botCheckScriptOrigin)) {
    throw new Error("smoke: the adapter names no bot-check script origin");
  }
  if (artifact?.versionJson === null || typeof artifact?.versionJson !== "object") throw new Error("smoke: the artifact has no version.json");
  return SMOKE_IDS.flatMap((id) => DERIVE[id](env, adapter, artifact).map((check) => ({ id, ...check })));
}

/** JSON with every object's keys sorted, at every depth, so key order cannot fail a comparison. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v !== null && typeof v === "object") return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** Every way `answer` ({status, header(name), body}) misses `expect`; empty when it meets it. */
export function judge(expect, answer) {
  const problems = [];
  if (answer.status !== expect.status) problems.push(`answered ${answer.status}, not ${expect.status}`);
  for (const s of expect.bodyIncludes ?? []) if (!answer.body.includes(s)) problems.push(`the body lacks ${s}`);
  for (const [h, s] of Object.entries(expect.headerIncludes ?? {})) {
    if (!(answer.header(h) ?? "").toLowerCase().includes(s.toLowerCase())) problems.push(`${h} lacks ${s}`);
  }
  for (const [h, s] of Object.entries(expect.headerExcludes ?? {})) {
    if ((answer.header(h) ?? "").toLowerCase().includes(s.toLowerCase())) problems.push(`${h} carries ${s}`);
  }
  if (expect.jsonEquals !== undefined) {
    let got;
    try { got = JSON.parse(answer.body); } catch { got = undefined; }
    if (canonical(got) !== canonical(expect.jsonEquals)) problems.push(`serves ${answer.body.slice(0, 200)}, not ${JSON.stringify(expect.jsonEquals)}`);
  }
  return problems;
}

/**
 * Asks each obligation, retrying a failing one up to `attempts` times `delayMs` apart (a new
 * route takes seconds to reach the edge). Resolves to `[{id, url, problems}]` for the failures.
 */
export async function runSmoke(obligations, { fetch, sleep, attempts, delayMs }) {
  if (!Number.isInteger(attempts) || attempts < 1 || !Number.isInteger(delayMs) || delayMs < 0) {
    throw new Error("smoke: attempts and delayMs are required");
  }
  const failures = [];
  for (const o of obligations) {
    let problems = [];
    for (let i = 0; i < attempts; i++) {
      if (i > 0) await sleep(delayMs);
      problems = judge(o.expect, await fetch(o.url));
      if (problems.length === 0) break;
    }
    if (problems.length) failures.push({ id: o.id, url: o.url, problems });
  }
  return failures;
}
