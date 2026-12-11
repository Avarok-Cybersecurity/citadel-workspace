/**
 * What our relay servers measured, beside what members' agents report. Billing and the plan's relay
 * limit count the agents' reports (turn-cap.mjs), which are claims; only a relay sees the bytes
 * themselves. Every hour each server posts the bytes it relayed per workspace tag
 * (deploy/turn/server/turn-usage.py), and the monitor says so when a workspace's agents report
 * clearly less. Nothing is billed or cut from this: it is how we would know the claims are wrong.
 *
 * A report is `{"server", "at", "tags": {tag: bytes}}`, signed with HMAC-SHA256 under the secret
 * that server already shares with us.
 */
import { json, readText, refuse } from "../http.mjs";
import { workspaceTag } from "./pool.mjs";

const BODY_LIMIT = 1024 * 1024;
const DAY_SECONDS = 86400;
/** A server that could not reach us keeps its reports and sends them when it can, for this long. */
const OLDEST_SECONDS = 14 * DAY_SECONDS;
const CLOCK_SKEW_SECONDS = 300;
const KEPT_SECONDS = 120 * DAY_SECONDS;
/** Under-reporting worth saying: a gigabyte and a quarter more than was reported. */
const TOLERANCE = { bytes: 1e9, ratio: 1.25 };
export const SIGNATURE_HEADER = "x-citadel-turn-signature";
const utf8 = new TextEncoder();

async function signedBy(secret, body, signature) {
  if (!/^[0-9a-f]{64}$/.test(signature ?? "")) return false;
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g), (h) => Number.parseInt(h, 16));
  return crypto.subtle.verify("HMAC", key, bytes, utf8.encode(`citadel-turn-usage\n${body}`));
}

function parsed(text) {
  try {
    const { server, at, tags } = JSON.parse(text);
    const entries = Object.entries(tags);
    const whole = (n) => Number.isSafeInteger(n) && n >= 0;
    return typeof server === "string" && whole(at) && entries.every(([tag, bytes]) => /^[0-9a-f]{24}$/.test(tag) && whole(bytes)) ? { server, at, entries } : null;
  } catch {
    return null;
  }
}

/** `POST /api/turn-usage`. */
export async function receiveTurnUsage(io, { servers }, request) {
  const body = await readText(request, BODY_LIMIT);
  if (body.error) return body.error;
  const report = parsed(body.text);
  if (report === null) return refuse("malformed-request", "not a relay usage report", 400);
  const server = servers.find((s) => s.id === report.server);
  // One answer for an unknown server and a bad signature: neither is told which.
  if (!server || !(await signedBy(server.secret, body.text, request.headers.get(SIGNATURE_HEADER)))) return refuse("unauthorized", "not signed by a relay server", 401);
  const now = io.now();
  if (report.at > now + CLOCK_SKEW_SECONDS || report.at < now - OLDEST_SECONDS) return refuse("malformed-request", "the report's time is too far from now", 400);
  await io.turnUsage.record(report);
  return json({ ok: true });
}

export class TurnUsageStore {
  constructor(db) {
    this.db = db;
  }

  async record({ server, at, entries }) {
    await this.db
      .prepare("INSERT OR IGNORE INTO turn_usage (server_id, reported_at, tag, bytes) SELECT ?1, ?2, key, value FROM json_each(?3)")
      .bind(server, at, JSON.stringify(Object.fromEntries(entries)))
      .run();
  }

  /** Bytes reported under any of `tags` from `start` until `end`. */
  async measured(tags, start, end) {
    const row = await this.db
      .prepare("SELECT COALESCE(SUM(bytes), 0) AS bytes FROM turn_usage WHERE tag IN (SELECT value FROM json_each(?1)) AND reported_at >= ?2 AND reported_at < ?3")
      .bind(JSON.stringify(tags), start, end)
      .first();
    return row.bytes;
  }

  async purge(now) {
    await this.db.prepare("DELETE FROM turn_usage WHERE reported_at < ?").bind(now - KEPT_SECONDS).run();
  }
}

/** Bytes our servers measured for a workspace in `period` so far. */
export async function measuredFor(io, servers, tenantId, period) {
  const tags = [];
  // A credential is tagged with the day it expires, which may be the day after it was used.
  const last = Math.floor(Math.min(period.period_end, io.now()) / DAY_SECONDS) + 1;
  for (let day = Math.floor(period.period_start / DAY_SECONDS); day <= last; day += 1) {
    tags.push(...(await Promise.all(servers.map((s) => workspaceTag(s.secret, tenantId, day)))));
  }
  return io.turnUsage.measured(tags, period.period_start, period.period_end);
}

/** Whether agents' reports fall clearly short of what our servers measured. */
export const underReported = (measured, reported) => measured - reported > TOLERANCE.bytes && measured > reported * TOLERANCE.ratio;
