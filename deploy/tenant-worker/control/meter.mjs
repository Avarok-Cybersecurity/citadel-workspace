/**
 * What one tenant's object measures, per billing period: bytes and frames in, bytes out, the
 * seconds during which any socket was open, and the most sockets open at once. Pure: the object
 * reports each event with the time it happened (ms) and persists `snapshot()` itself
 * (usage-table.mjs); nothing here reads a clock or touches storage.
 *
 * Totals are absolute for their period, never deltas, so writing the same snapshot twice (an
 * alarm that runs twice) changes nothing.
 */
import { METERING } from "./plans.mjs";

const EMPTY = {
  bytes_in: 0, bytes_out: 0, frames_in: 0, active_seconds: 0, peak_connections: 0,
  // Of what crossed the object, the P2P traffic the node relayed between peers (received from the
  // senders) and the group fan-out it sent to members: the node's own counts (`traffic`).
  relayed_p2p_bytes: 0, group_fanout_bytes: 0,
  // TURN bytes members' agents reported (server-wasm turn.rs): they never cross the object, so
  // they are not part of bytes_in, and the relay quota adds them to it (ice.mjs).
  turn_bytes: 0,
  // TURN bytes claimed in reports the per-member ceiling refused (turn-cap.mjs): not billed,
  // kept so a member's agent over its ceiling shows in the period's record.
  turn_refused_bytes: 0,
  // What apps cost (server-wasm usage.rs, control/apps-usage.mjs): the bodies server egress
  // brought in, which never cross the object's sockets, and the iHTTP frames the node relayed,
  // which did and are already in bytes_in. Which of them the quota counts is tiers.json's.
  app_egress_bytes: 0, app_relay_ihttp_bytes: 0,
  // What members' datagram pairs relayed through our WebTransport edges this period, as the edges
  // measured it (wt/pair-usage.mjs): never crosses the object, so it is set, not added to.
  wt_pair_bytes: 0,
};

/** The totals a period's relay quota adds up (tiers.json `metering.relay_quota_fields`). */
export const RELAY_QUOTA_FIELDS = Object.freeze([...(METERING.relay_quota_fields ?? [])]);
if (RELAY_QUOTA_FIELDS.length === 0 || new Set(RELAY_QUOTA_FIELDS).size !== RELAY_QUOTA_FIELDS.length || !RELAY_QUOTA_FIELDS.every((f) => Object.hasOwn(EMPTY, f))) {
  throw new Error(`tiers.json metering.relay_quota_fields names distinct metered totals (${JSON.stringify(METERING.relay_quota_fields)})`);
}

/** Each split total, and the node counter (server-wasm `TenantServer::traffic`) it grows with. */
const TRAFFIC = [
  ["relayed_p2p_bytes", "relayed_p2p_rx"],
  ["group_fanout_bytes", "group_broadcast_tx"],
];
const NO_TRAFFIC = Object.fromEntries(TRAFFIC.map(([, counter]) => [counter, 0]));

/**
 * What `sample` adds to `last`, per node counter. The counters only grow while a node runs, so a
 * count below the last one is a node that started again, from zero: all of it is new.
 */
export function trafficGrowth(last, sample) {
  return Object.fromEntries(
    TRAFFIC.map(([, counter]) => {
      const now = sample[counter];
      if (!Number.isFinite(now) || now < 0) throw new Error(`traffic ${counter} is a byte count (${JSON.stringify(now)})`);
      return [counter, now >= last[counter] ? now - last[counter] : now];
    }),
  );
}

/** What a period's relay quota counts: the sum of `RELAY_QUOTA_FIELDS`, one quota for all of them. */
export function relayBytes(period) {
  let total = 0;
  for (const field of RELAY_QUOTA_FIELDS) {
    if (!Number.isSafeInteger(period[field]) || period[field] < 0) throw new Error(`period ${field} is a byte count (${JSON.stringify(period[field])})`);
    total += period[field];
  }
  return total;
}

/** The UTC calendar month holding `nowMs`, as `{start, end}` in seconds. */
export function calendarMonth(nowMs) {
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return { start: start / 1000, end: end / 1000 };
}

/**
 * The period `nowMs` falls in: the Stripe period the entitlements carry, or the calendar month
 * when they carry none (`fallback: true`, so a meter on it knows to give way to the real period;
 * see `Meter.adopt`). A Stripe period that has ended before its renewal arrived is rolled on by
 * its own length; the renewal's `setEntitlements` then corrects the boundary.
 */
export function periodAt(entitlements, nowMs) {
  const start = entitlements?.period_start;
  const end = entitlements?.period_end;
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start) return { ...calendarMonth(nowMs), fallback: true };
  const now = Math.floor(nowMs / 1000);
  if (now < end) return { start, end, fallback: false };
  const length = end - start;
  const skipped = Math.floor((now - start) / length);
  return { start: start + skipped * length, end: start + (skipped + 1) * length, fallback: false };
}

export class Meter {
  /** `saved`: this period's totals as last persisted (an object restarted mid-period resumes them). */
  constructor(period, saved, nowMs) {
    this.period = period;
    this.totals = { ...EMPTY, ...pick(saved) };
    this.activeMs = this.totals.active_seconds * 1000;
    this.mark = nowMs;
    this.open = new Map();
    // The node's counters at the last `traffic` sample; the node starts after the meter.
    this.lastTraffic = NO_TRAFFIC;
  }

  /** The node's traffic counters now (null before the node has started): their growth is this period's. */
  traffic(sample) {
    if (sample === null) return;
    const growth = trafficGrowth(this.lastTraffic, sample);
    for (const [total, counter] of TRAFFIC) this.totals[total] += growth[counter];
    this.lastTraffic = Object.fromEntries(TRAFFIC.map(([, counter]) => [counter, sample[counter]]));
  }

  /** `bytes` more TURN bytes, as one member's agent reported them. */
  turn(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`TURN usage is a byte count (${JSON.stringify(bytes)})`);
    this.totals.turn_bytes += bytes;
  }

  /**
   * The edges' measure of this period's pair bytes, absolute. Never lowered: a total read while a
   * report was still in flight is behind, never ahead.
   */
  wtPairs(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`pair usage is a byte count (${JSON.stringify(bytes)})`);
    this.totals.wt_pair_bytes = Math.max(this.totals.wt_pair_bytes, bytes);
  }

  /** `bytes` claimed in a TURN report the per-member ceiling refused. */
  turnRefused(bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`TURN usage is a byte count (${JSON.stringify(bytes)})`);
    this.totals.turn_refused_bytes += bytes;
  }

  /** `bytes` more of a server egress answer an app's `net.server` call brought in. */
  appEgress(bytes) {
    this.#app("app_egress_bytes", bytes);
  }

  /** `bytes` more of iHTTP frames the node relayed between members' apps. */
  appRelay(bytes) {
    this.#app("app_relay_ihttp_bytes", bytes);
  }

  #app(total, bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error(`app usage is a byte count (${JSON.stringify(bytes)})`);
    this.totals[total] += bytes;
  }

  get openCount() {
    return this.open.size;
  }

  /** Whether one more socket fits under `max` (null: no limit, an unlimited grant's). */
  admits(max) {
    return max === null || this.open.size < max;
  }

  connect(id, nowMs) {
    this.#tick(nowMs);
    this.open.set(id, { n: id, frames: 0, bytes_in: 0, bytes_out: 0, opened_ms: nowMs });
    this.totals.peak_connections = Math.max(this.totals.peak_connections, this.open.size);
  }

  /** The connection's record, once; null for one already released (close and error both fire). */
  disconnect(id, nowMs) {
    const conn = this.open.get(id);
    if (!conn) return null;
    this.#tick(nowMs);
    this.open.delete(id);
    return { ...conn, open_ms: nowMs - conn.opened_ms };
  }

  inbound(id, bytes) {
    const conn = this.open.get(id);
    if (!conn) return;
    conn.frames += 1;
    conn.bytes_in += bytes;
    this.totals.frames_in += 1;
    this.totals.bytes_in += bytes;
  }

  outbound(id, bytes) {
    const conn = this.open.get(id);
    if (!conn) return;
    conn.bytes_out += bytes;
    this.totals.bytes_out += bytes;
  }

  /** The open connections' own counters, for the object's stats. */
  connections() {
    return [...this.open.values()];
  }

  /** This period's totals as of `nowMs`, keyed by the period, ready to persist. */
  snapshot(nowMs) {
    this.#tick(nowMs);
    return {
      period_start: this.period.start,
      period_end: this.period.end,
      ...this.totals,
      active_seconds: Math.floor(this.activeMs / 1000),
      connections: this.open.size,
    };
  }

  /**
   * Moves to `period`. The same period (perhaps with a corrected end) is adopted in place and
   * returns null. A later one closes this one: its final snapshot is returned for the caller to
   * persist, and counting starts again from the sockets still open. An earlier one (a stale
   * event) is ignored. Keyed on the start, so a second call with the same period resets nothing.
   */
  adopt(period, nowMs) {
    if (period.start === this.period.start) {
      this.period = period;
      return null;
    }
    // An earlier Stripe period is a stale renewal and is ignored. The calendar-month fallback is not
    // a billing period: the first Stripe period replaces it whenever that period began, which on
    // the first of a month is before the fallback's own start.
    if (period.start < this.period.start && !this.period.fallback) return null;
    const closed = this.snapshot(nowMs);
    this.period = period;
    this.totals = { ...EMPTY, peak_connections: this.open.size };
    this.activeMs = 0;
    return closed;
  }

  #tick(nowMs) {
    if (this.open.size > 0 && nowMs > this.mark) this.activeMs += nowMs - this.mark;
    this.mark = Math.max(this.mark, nowMs);
  }
}

function pick(saved) {
  if (!saved) return {};
  return Object.fromEntries(Object.keys(EMPTY).map((k) => [k, Number(saved[k] ?? 0)]));
}
