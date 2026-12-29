/**
 * Which relay's WebTransport edge a member is given, from what the Worker already knows: the
 * inventory, the every-minute TURN checks (turn/health.mjs) and each edge's own heartbeat
 * (wt/status.mjs). Pure apart from hashing: no clock, no storage, no network.
 *
 * Unlike TURN, nothing here falls back. WebTransport is an upgrade over a WebSocket that already
 * works, so a relay is given only when everything known says it will work: a doubtful one is left
 * out, and when every one is, the member is given none and stays on the WebSocket.
 */
import { freshReadings, knownFailing } from "../turn/health.mjs";
import { orderFor } from "../turn/pool.mjs";

/** Seconds a heartbeat speaks for: three missed of the every-minute timer. */
export const EDGE_FRESH_SECONDS = 180;
/** A relay this full takes no new member: the room left is for the members it already has. */
export const HEADROOM = 0.9;

/** The tenth of its capacity an edge has in use, so loads that differ by a few sessions tie. */
export const loadDecile = ({ active, max }) => Math.floor((active * 10) / max);

/** Whether a heartbeat says its edge can take one more member now. */
function ready(beat, nowS) {
  if (!beat || Math.abs(nowS - beat.reported_at) > EDGE_FRESH_SECONDS) return false;
  return beat.ready === 1 && beat.max > 0 && beat.active < beat.max * HEADROOM;
}

/**
 * The server to give, or null.
 * `servers`: `[{id, webtransport, hasSecret, ...}]`, the inventory's, each with whether this Worker
 * holds its WT_EDGE_SECRET_<ID>. `turnReadings`: turn_health rows. `edgeReadings`: wt_edge_health
 * rows. `key`: what keeps one member on one relay while loads tie (tenant, member and day).
 */
export async function chooseWebTransportRoute({ servers, turnReadings, edgeReadings, nowS, key }) {
  const turn = freshReadings(turnReadings, nowS);
  const beats = new Map(edgeReadings.map((r) => [r.server_id, r]));
  const eligible = servers.filter((s) => s.webtransport === true && s.hasSecret === true && !knownFailing(turn, s.id) && ready(beats.get(s.id), nowS));
  if (eligible.length === 0) return null;
  const least = Math.min(...eligible.map((s) => loadDecile(beats.get(s.id))));
  const [chosen] = await orderFor(eligible.filter((s) => loadDecile(beats.get(s.id)) === least), key);
  return chosen;
}

/** Whether a heartbeat says its edge's pair pool can seat one more pair's two sides now. */
function pairRoom(beat) {
  return Number.isInteger(beat.pair_max) && beat.pair_max > 0 && Number.isInteger(beat.pair_active) && beat.pair_active < beat.pair_max * HEADROOM;
}

/**
 * The server a datagram pair is given, or null. `named`: the relay the opener was given, for the
 * other seat or a renewal: that relay or none, if it still runs the edge and beats; its pair pool
 * is not checked, since the pair holds its place there already. Otherwise the open edge with the
 * most room in its pair pool, as `chooseWebTransportRoute` picks among loads.
 */
export async function choosePairRelay({ servers, turnReadings, edgeReadings, nowS, key, named }) {
  const turn = freshReadings(turnReadings, nowS);
  const beats = new Map(edgeReadings.map((r) => [r.server_id, r]));
  const beating = (s) => {
    const beat = beats.get(s.id);
    return s.webtransport === true && s.hasSecret === true && !knownFailing(turn, s.id) && beat !== undefined && Math.abs(nowS - beat.reported_at) <= EDGE_FRESH_SECONDS && beat.ready === 1;
  };
  if (named !== null) return servers.find((s) => s.id === named && beating(s)) ?? null;
  const eligible = servers.filter((s) => beating(s) && pairRoom(beats.get(s.id)));
  if (eligible.length === 0) return null;
  const decile = (s) => loadDecile({ active: beats.get(s.id).pair_active, max: beats.get(s.id).pair_max });
  const least = Math.min(...eligible.map(decile));
  const [chosen] = await orderFor(eligible.filter((s) => decile(s) === least), key);
  return chosen;
}
