/**
 * What datagram pairs relayed, counted against the workspace's relay allowance. Only our edges
 * carry pair traffic, so their own count is the meter: every minute each edge posts the bytes its
 * pairs relayed since its last report, by the workspace tag the pairs' tokens carried
 * (deploy/turn server/wt-edge-ops.py), and a tenant's object adds up its own tags for the period
 * (`pairBytesFor`) into its meter's `wt_pair_bytes` (meter.mjs), one of tiers.json's
 * `relay_quota_fields`.
 *
 * A report is `{"server", "at", "tags": {tag: bytes}}`, signed as every edge post is
 * (edge-signature.mjs) under its own domain.
 */
import { json, readText, refuse } from "../http.mjs";
import { workspaceTag } from "../turn/pool.mjs";
import { signAsEdge, signedByEdge } from "./edge-signature.mjs";

const BODY_LIMIT = 1024 * 1024;
const DAY_SECONDS = 86400;
/** A relay that could not reach us keeps its reports and sends them when it can, for this long. */
const OLDEST_SECONDS = 14 * DAY_SECONDS;
const CLOCK_SKEW_SECONDS = 300;
/** Past the longest billing period, with room: a closed period's total is in its persisted snapshot. */
const KEPT_SECONDS = 120 * DAY_SECONDS;
const DOMAIN = "citadel-wt-pair-usage\n";

/** The signature a relay sends for `body` (its tests compute the same). */
export const signPairUsage = (secret, body) => signAsEdge(secret, DOMAIN, body);

function parsed(text) {
  try {
    const { server, at, tags } = JSON.parse(text);
    const whole = (n) => Number.isSafeInteger(n) && n >= 0;
    if (typeof server !== "string" || !whole(at) || tags === null || typeof tags !== "object" || Array.isArray(tags)) return null;
    const entries = Object.entries(tags);
    return entries.every(([tag, bytes]) => /^[0-9a-f]{24}$/.test(tag) && whole(bytes)) ? { server, at, entries } : null;
  } catch {
    return null;
  }
}

/** `POST /api/wt-pair-usage`. `secrets` is config's `edgeSecrets` (wt/edge-address.mjs). */
export async function receiveWtPairUsage(io, secrets, request) {
  const body = await readText(request, BODY_LIMIT);
  if (body.error) return body.error;
  const report = parsed(body.text);
  if (report === null) return refuse("malformed-request", "not a pair usage report", 400);
  const secret = secrets.get(report.server);
  // One answer for an unknown relay and a bad signature: neither is told which.
  if (secret === undefined || !(await signedByEdge(secret, DOMAIN, body.text, request.headers.get("x-citadel-wt-edge-signature")))) {
    return refuse("unauthorized", "not signed by an edge relay", 401);
  }
  const now = io.now();
  if (report.at > now + CLOCK_SKEW_SECONDS || report.at < now - OLDEST_SECONDS) return refuse("malformed-request", "the report's time is too far from now", 400);
  await io.wtPairUsage.record(report);
  return json({ ok: true });
}

export class WtPairUsageStore {
  constructor(db) {
    this.db = db;
  }

  async record({ server, at, entries }) {
    await this.db
      .prepare("INSERT OR IGNORE INTO wt_pair_usage (server_id, reported_at, tag, bytes) SELECT ?1, ?2, key, value FROM json_each(?3)")
      .bind(server, at, JSON.stringify(Object.fromEntries(entries)))
      .run();
  }

  /** Bytes reported under any of `tags` from `start` until `end`. */
  async measured(tags, start, end) {
    const row = await this.db
      .prepare("SELECT COALESCE(SUM(bytes), 0) AS bytes FROM wt_pair_usage WHERE tag IN (SELECT value FROM json_each(?1)) AND reported_at >= ?2 AND reported_at < ?3")
      .bind(JSON.stringify(tags), start, end)
      .first();
    return row.bytes;
  }

  async purge(now) {
    await this.db.prepare("DELETE FROM wt_pair_usage WHERE reported_at < ?").bind(now - KEPT_SECONDS).run();
  }
}

/**
 * Bytes the edges measured for `tenantId`'s pairs in `period` (`{start, end}`, seconds) up to
 * `nowS`. `secrets` is every edge's (wt/edge-address.mjs): a pair's tag is made under its relay's.
 */
export async function pairBytesFor(store, secrets, tenantId, period, nowS) {
  const tags = [];
  // A token is tagged with the day it expires, which may be the day after it was minted.
  const last = Math.floor(Math.min(period.end, nowS) / DAY_SECONDS) + 1;
  for (let day = Math.floor(period.start / DAY_SECONDS); day <= last; day += 1) {
    tags.push(...(await Promise.all([...secrets.values()].map((secret) => workspaceTag(secret, tenantId, day)))));
  }
  return tags.length === 0 ? 0 : store.measured(tags, period.start, period.end);
}
