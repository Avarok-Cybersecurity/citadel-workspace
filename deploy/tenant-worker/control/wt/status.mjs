/**
 * Each WebTransport edge's heartbeat: every minute the relay posts how many sessions its edge holds,
 * how many it may, and whether it is ready (its certificate is a real one with time left and the
 * edge answers its own health check). deploy/turn/server writes the other end.
 *
 * A heartbeat is `{"server", "at", "active", "max", "ready"}`, signed with HMAC-SHA256 under the
 * secret that relay's edge shares with us (WT_EDGE_SECRET_<ID>), over the domain-separated body.
 * The Worker cannot reach an edge itself (no UDP from a Worker), so this is the only health and load
 * it has; a missing or old one means that edge is not given to anyone (choose.mjs).
 */
import { json, readText, refuse } from "../http.mjs";

const BODY_LIMIT = 1024;
/** A heartbeat this far from now is refused: it would be stale on arrival, or is not one. */
const CLOCK_SKEW_SECONDS = 300;
export const STATUS_SIGNATURE_HEADER = "x-citadel-wt-edge-signature";
const DOMAIN = "citadel-wt-edge-status\n";
const utf8 = new TextEncoder();

async function signedBy(secret, body, signature) {
  if (!/^[0-9a-f]{64}$/.test(signature ?? "")) return false;
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const bytes = Uint8Array.from(signature.match(/../g), (h) => Number.parseInt(h, 16));
  return crypto.subtle.verify("HMAC", key, bytes, utf8.encode(`${DOMAIN}${body}`));
}

/** The signature a relay sends for `body` (its tests, and the relay's script, compute the same). */
export async function signHeartbeat(secret, body) {
  const key = await crypto.subtle.importKey("raw", utf8.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8.encode(`${DOMAIN}${body}`)));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

function parsed(text) {
  try {
    const { server, at, active, max, ready } = JSON.parse(text);
    const whole = (n) => Number.isSafeInteger(n) && n >= 0;
    const fits = typeof server === "string" && whole(at) && whole(active) && whole(max) && typeof ready === "boolean";
    return fits ? { server, at, active, max, ready } : null;
  } catch {
    return null;
  }
}

/** `POST /api/wt-edge-status`. `secrets` is config's `edgeSecrets` (wt/edge-address.mjs). */
export async function receiveEdgeStatus(io, secrets, request) {
  const body = await readText(request, BODY_LIMIT);
  if (body.error) return body.error;
  const report = parsed(body.text);
  if (report === null) return refuse("malformed-request", "not an edge heartbeat", 400);
  const secret = secrets.get(report.server);
  // One answer for an unknown relay and a bad signature: neither is told which.
  if (secret === undefined || !(await signedBy(secret, body.text, request.headers.get(STATUS_SIGNATURE_HEADER)))) {
    return refuse("unauthorized", "not signed by an edge relay", 401);
  }
  if (Math.abs(report.at - io.now()) > CLOCK_SKEW_SECONDS) return refuse("malformed-request", "the heartbeat's time is too far from now", 400);
  await io.wtEdgeHealth.record(report);
  return json({ ok: true });
}

export class WtEdgeHealthStore {
  constructor(db) {
    this.db = db;
  }

  /** Keeps `report` unless a newer one is already held: heartbeats may arrive out of order. */
  async record({ server, at, active, max, ready }) {
    await this.db
      .prepare(
        "INSERT INTO wt_edge_health (server_id, active, max, ready, reported_at) VALUES (?1, ?2, ?3, ?4, ?5) " +
          "ON CONFLICT (server_id) DO UPDATE SET active = excluded.active, max = excluded.max, ready = excluded.ready, " +
          "reported_at = excluded.reported_at WHERE excluded.reported_at > wt_edge_health.reported_at",
      )
      .bind(server, active, max, ready ? 1 : 0, at)
      .run();
  }

  /** Every edge's last heartbeat. Unreadable is none: then no edge is given (choose.mjs), never all. */
  async readings() {
    try {
      return (await this.db.prepare("SELECT server_id, active, max, ready, reported_at FROM wt_edge_health").all()).results;
    } catch (e) {
      console.error(`[wt] edge health could not be read, so no edge is given: ${e?.message ?? e}`);
      return [];
    }
  }
}
