/**
 * The WebTransport edge's region loop (run hourly by .github/workflows/wt-edge.yml): reads the
 * machines (fly Machines API) and each region's last window of sessions and client round trips
 * (fly's Prometheus, which scrapes the edge's /metrics with a region label), asks
 * lib/wt-edge-scale-policy.mjs what to change, and changes it.
 *
 *   FLY_API_TOKEN=... node scripts/wt-edge-scale.mjs --dry-run | --apply
 *
 * A new region's machine is a copy of the primary's (image, env, secrets, size, checks), so the
 * next `fly deploy` updates it with the rest.
 */
import { readFileSync } from "node:fs";
import { decide, flyTomlFacts } from "./lib/wt-edge-scale-policy.mjs";

const MODE = process.argv[2];
if (MODE !== "--dry-run" && MODE !== "--apply") {
  console.error("usage: node scripts/wt-edge-scale.mjs --dry-run | --apply");
  process.exit(2);
}
const TOKEN = process.env.FLY_API_TOKEN;
if (!TOKEN) {
  console.error("FLY_API_TOKEN is not set");
  process.exit(2);
}
const AUTH = TOKEN.startsWith("FlyV1 ") ? TOKEN : `Bearer ${TOKEN}`;
const here = (path) => new URL(`../deploy/wt-edge/${path}`, import.meta.url);
const policy = JSON.parse(readFileSync(here("scale-policy.json"), "utf8"));
const { app, primary, maxSessions } = flyTomlFacts(readFileSync(here("fly.toml"), "utf8"));
const MACHINES = `https://api.machines.dev/v1/apps/${app}/machines`;

async function call(url, init = {}) {
  const r = await fetch(url, { ...init, headers: { authorization: AUTH, "content-type": "application/json", ...init.headers } });
  if (!r.ok) throw new Error(`${init.method ?? "GET"} ${url.replace(/\?.*/, "")} answered ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.status === 204 ? null : r.json();
}

/** `{ region: number }` for one PromQL expression aggregated by region. */
async function byRegion(expr) {
  const url = new URL(`https://api.fly.io/prometheus/${policy.org}/api/v1/query`);
  url.searchParams.set("query", expr);
  const body = await call(url.href);
  if (body.status !== "success") throw new Error(`prometheus: ${JSON.stringify(body).slice(0, 300)}`);
  return Object.fromEntries(body.data.result.map((s) => [s.metric.region, Number(s.value[1])]));
}

const sel = `{app="${app}"}`;
const w = `[${policy.window_hours}h]`;
const [relayed, rttSum, samples, peak] = await Promise.all([
  byRegion(`sum by (region) (increase(edge_sessions_relayed_total${sel}${w}))`),
  byRegion(`sum by (region) (increase(edge_client_rtt_ms_sum${sel}${w}))`),
  byRegion(`sum by (region) (increase(edge_client_rtt_samples_total${sel}${w}))`),
  byRegion(`max by (region) (max_over_time(edge_sessions_active${sel}${w}))`),
]);
const load = {};
for (const region of new Set([...Object.keys(relayed), ...Object.keys(samples), ...Object.keys(peak)])) {
  const n = Math.round(samples[region] ?? 0);
  load[region] = {
    relayed: Math.round(relayed[region] ?? 0),
    samples: n,
    rttMs: n > 0 ? (rttSum[region] ?? 0) / n : null,
    peakActive: Math.round(peak[region] ?? 0),
  };
}

const all = await call(MACHINES);
const live = all.filter((m) => m.state !== "destroyed" && m.state !== "destroying");
const machines = live.map((m) => ({ id: m.id, region: m.region, createdAt: Date.parse(m.created_at) }));
console.log(`machines: ${machines.map((m) => `${m.region}:${m.id}`).join(" ") || "none"}`);
console.log(`load: ${JSON.stringify(load)}`);

const { actions, warnings } = decide({ policy, primary, maxSessions, machines, load, now: Date.now() });
for (const warning of warnings) console.log(`::warning::${warning}`);
if (actions.length === 0) console.log("no change");

for (const action of actions) {
  console.log(`${MODE === "--apply" ? "" : "(dry run) "}${action.kind} ${action.region}${action.id ? ` ${action.id}` : ""}: ${action.why}`);
  if (MODE !== "--apply") continue;
  if (action.kind === "remove") {
    await call(`${MACHINES}/${action.id}?force=true`, { method: "DELETE" });
  } else {
    const template = live
      .filter((m) => m.region === primary)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0] ?? live[0];
    if (!template) throw new Error("no machine to copy: deploy the app first (wt-edge.yml)");
    const created = await call(MACHINES, { method: "POST", body: JSON.stringify({ region: action.region, config: template.config }) });
    console.log(`created ${created.id} in ${action.region}`);
  }
}
