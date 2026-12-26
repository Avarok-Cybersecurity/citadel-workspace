/**
 * What can be known before anything is made, read-only: does the token work, can it read each kind
 * of thing it is to make, which plan is the account on, and how much of the month's allowance is
 * used. What the token may not read is UNKNOWN, never a pass.
 */
import { ACCOUNT_ID } from "./names.mjs";

/** Included in Workers Paid each month (Cloudflare's pricing pages, read 2026-12-25). */
export const INCLUDED = Object.freeze({
  "Worker requests": 10e6, "Durable Object requests": 1e6, "D1 rows read": 25e9, "D1 rows written": 50e6,
});
const NEAR = 0.8;

const QUERY = `query ProofUsage($account: string!, $from: Time!, $to: Time!, $day: Date!) {
  viewer { accounts(filter: { accountTag: $account }) {
    workers: workersInvocationsAdaptive(limit: 1, filter: { datetime_geq: $from, datetime_leq: $to }) { sum { requests } }
    objects: durableObjectsInvocationsAdaptiveGroups(limit: 1, filter: { datetime_geq: $from, datetime_leq: $to }) { sum { requests } }
    d1: d1AnalyticsAdaptiveGroups(limit: 1, filter: { date_geq: $day }) { sum { rowsRead rowsWritten } }
  } }
}`;

/** The month's use against INCLUDED: `[{name, used, status}]`, status OK, NEAR or UNKNOWN. Pure. */
export function judgeUsage(used) {
  return Object.entries(INCLUDED).map(([name, included]) => {
    const n = used?.[name];
    return Number.isFinite(n) ? { name, used: n, status: n >= NEAR * included ? "NEAR" : "OK" } : { name, used: null, status: "UNKNOWN" };
  });
}

/** `{refusals, unknown, lines}`: refusals stop a create; unknowns are said, and do not. */
export async function preflight(cf, now) {
  const refusals = [], unknown = [], lines = [];
  const note = (status, what) => lines.push(`${status.padEnd(8)}${what}`);
  const ask = async (f) => {
    try { return { value: await f() }; } catch (e) { return { error: e.message, denied: [401, 403].includes(e.status) }; }
  };

  for (const kind of ["worker", "namespace", "d1", "route"]) {
    const r = await ask(() => cf.lists[kind]());
    if (r.value) note("OK", `the token can list every ${kind} (${r.value.length} there)`);
    else { refusals.push(`the token cannot list ${kind}s`); note("REFUSED", `${kind}: ${r.error}`); }
  }
  // No request says which permissions a token holds without API Tokens Read, and none shows a write
  // permission without writing. A missing one is refused by Cloudflare before anything is made.
  unknown.push("the token's write permissions");
  note("UNKNOWN", "whether the token may write each of them: only a write shows it");

  const plan = await ask(() => cf.send("GET", `/accounts/${ACCOUNT_ID}/subscriptions`));
  if (plan.value) note("OK", `the account's plans: ${plan.value.result.map((s) => s.rate_plan?.public_name ?? s.rate_plan?.id).join(", ") || "none listed"}`);
  else { unknown.push("the account's plan"); note("UNKNOWN", `the account's plan${plan.denied ? " (the token may not read billing)" : `: ${plan.error}`}`); }

  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const usage = await ask(async () => {
    const answer = await cf.send("POST", "/graphql", { body: { query: QUERY, variables: { account: ACCOUNT_ID, from, to: now.toISOString(), day: from.slice(0, 10) } } });
    if (answer.errors?.length) throw new Error(answer.errors.map((e) => e.message).join("; "));
    const [a] = answer.data.viewer.accounts;
    // An account with no traffic of a kind has no row for it.
    const sum = (rows, field) => (Array.isArray(rows) ? rows[0]?.sum[field] ?? 0 : undefined);
    return { "Worker requests": sum(a.workers, "requests"), "Durable Object requests": sum(a.objects, "requests"), "D1 rows read": sum(a.d1, "rowsRead"), "D1 rows written": sum(a.d1, "rowsWritten") };
  });
  for (const u of judgeUsage(usage.value)) {
    note(u.status, `${u.name} this month: ${u.used ?? "not readable"} of ${INCLUDED[u.name]} included`);
    if (u.status === "NEAR") refusals.push(`${u.name} is near the month's allowance`);
    if (u.status === "UNKNOWN") unknown.push(`${u.name} this month`);
  }
  unknown.push("Durable Object running time this month");
  note("UNKNOWN", "Durable Object running time this month: not measured by this check");
  if (usage.error) lines.push(`        (${usage.denied ? "the token may not read analytics" : usage.error})`);
  return { refusals, unknown, lines };
}
