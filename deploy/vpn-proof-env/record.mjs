/**
 * What was made, written down as it is made: `intended` just before the request that makes a
 * thing, `made` with its Cloudflare id just after, `gone` once it is seen to be gone. Deleting
 * goes by this record alone (delete.mjs).
 *
 * Kept as GitHub deployment records in this repository (environment `vpn-proof-record`): each is
 * written once and cannot be edited, it outlives the run that wrote it whether that failed or was
 * cancelled, and it takes only `deployments: write`. It holds names and ids, no secret. Only
 * records written by a workflow's own token count.
 */
import { hostOf, isOurs, labelOf, routeOf } from "./names.mjs";

export const RECORD_ENVIRONMENT = "vpn-proof-record";
export const RECORD_AUTHOR = "github-actions[bot]";
const STATES = ["intended", "made", "gone"];

/** `entry`, or an error: nothing else is ever written or believed. */
export function checkEntry(entry) {
  const { env, kind, name, id, state } = entry ?? {};
  const host = hostOf(labelOf(env));
  const okName = kind === "environment" ? name === host : isOurs(kind, name) && (kind !== "route" || name === routeOf(host));
  const okId = state === "made" && kind !== "environment" ? typeof id === "string" && id.length > 0 : id === null || typeof id === "string";
  if (!/^[0-9a-f]{12}$/.test(env ?? "") || !okName || !STATES.includes(state) || !okId) {
    throw new Error(`the record holds an entry this environment never writes: ${JSON.stringify(entry)}`);
  }
  return entry;
}

/**
 * The environment that is still up according to `entries` (oldest first), or null:
 * `{env, host, since, items: [{kind, name, id, state}]}`, each item at its latest state.
 */
export function liveEnvironment(entries) {
  const envs = new Map();
  for (const e of entries.map((x) => ({ ...checkEntry(x), at: x.at }))) {
    if (!envs.has(e.env)) envs.set(e.env, { env: e.env, host: hostOf(labelOf(e.env)), since: e.at, gone: false, items: new Map() });
    const env = envs.get(e.env);
    if (e.kind === "environment") {
      env.gone = e.state === "gone";
      continue;
    }
    const key = `${e.kind} ${e.name}`;
    env.items.set(key, { kind: e.kind, name: e.name, id: e.id ?? env.items.get(key)?.id ?? null, state: e.state });
  }
  const live = [...envs.values()].filter((e) => !e.gone);
  if (live.length > 1) throw new Error(`the record says ${live.length} proof environments are up at once: ${live.map((e) => e.env).join(", ")}`);
  return live.length ? { env: live[0].env, host: live[0].host, since: live[0].since, items: [...live[0].items.values()] } : null;
}

/** Whether the environment `live` is old enough for the unattended delete at `now`. */
export function isDue(live, now, hours) {
  if (live === null) return false;
  const age = now - Date.parse(live.since);
  // An age that cannot be read is not a reason to leave it up.
  return !Number.isFinite(age) || age >= hours * 3600_000;
}

/** The record in GitHub, through `github(method, path, body)`. */
export function githubRecord(github, sha) {
  return {
    async read() {
      const found = [];
      for (let page = 1; ; page++) {
        const rows = await github("GET", `/deployments?environment=${RECORD_ENVIRONMENT}&per_page=100&page=${page}`);
        found.push(...rows);
        if (rows.length < 100) break;
      }
      return found
        .filter((d) => d.creator?.login === RECORD_AUTHOR && d.environment === RECORD_ENVIRONMENT)
        .sort((a, b) => a.id - b.id)
        .map((d) => ({ ...(typeof d.payload === "string" ? JSON.parse(d.payload) : d.payload), at: d.created_at }));
    },
    async write(entry) {
      checkEntry(entry);
      await github("POST", "/deployments", {
        ref: sha, environment: RECORD_ENVIRONMENT, task: RECORD_ENVIRONMENT, auto_merge: false, required_contexts: [],
        transient_environment: true, production_environment: false,
        description: `${entry.kind} ${entry.state}`, payload: entry,
      });
    },
  };
}
