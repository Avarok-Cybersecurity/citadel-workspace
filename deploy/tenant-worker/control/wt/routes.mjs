/**
 * The WebTransport route a member's agent is told (`wt_route`): which relay's edge to measure, and
 * later move its session onto, at what URL, and how to trust it. The workspace kernel asks through
 * the host object the Durable Object hands it (`wtRoute(memberId)`, server-wasm ice.rs); the answer
 * travels to the agent over the member's encrypted session. An agent that does not know the
 * question never asks it, so older agents are untouched.
 *
 * The answer is a route or null, never an error: no route means the member stays on the WebSocket,
 * which is what every member has today.
 */
import { chooseWebTransportRoute } from "./choose.mjs";
import { pairBytesFor } from "./pair-usage.mjs";
import { WtPairs } from "./pairs.mjs";
import { inventory, webTransportServers, wtProbeUrl, wtSessionUrl, wtUpstream } from "./inventory.mjs";

const DAY_SECONDS = 86400;

export class WtRoutes {
  /**
   * `cfg`: config's `{wtRoutes, edgeSecrets, controlHost}`. `io`: `{nowMs, turnReadings, edgeReadings}`
   * (turn/health.mjs, wt/status.mjs), and for datagram pairs (`pairs`, pairs.mjs) `relayAllowed` and
   * `pairUsage` (pair-usage.mjs `WtPairUsageStore`). `tenant()`: `{tenantId, slug}`, the slug as the socket reached
   * it (null before any socket has). `inv` is deploy/turn/inventory.json unless a test names another.
   */
  constructor(cfg, io, tenant, inv = inventory) {
    this.enabled = cfg.wtRoutes;
    this.secrets = cfg.edgeSecrets;
    this.controlHost = cfg.controlHost;
    this.io = io;
    this.tenant = tenant;
    this.inv = inv;
    this.pairs = new WtPairs(cfg, io, tenant, inv);
  }

  /**
   * `meter`'s snapshot at `nowMs` with the edges' measure of this tenant's pair bytes in it
   * (meter.mjs `wtPairs`). Unreadable is logged and leaves the last measure: the allowance then
   * lags by the bytes since, rather than every relay being refused for a storage fault.
   */
  async metered(meter, nowMs) {
    try {
      const { start, end } = meter.period;
      meter.wtPairs(await pairBytesFor(this.io.pairUsage, this.secrets, this.tenant().tenantId, { start, end }, Math.floor(nowMs / 1000)));
    } catch (e) {
      console.error(`[wt] pair usage could not be read; the last measure stands: ${e?.message ?? e}`);
    }
    return meter.snapshot(nowMs);
  }

  /** The route for `memberId`, or null (off, no slug yet, no tenant socket the edges relay to, no edge fit). */
  async route(memberId) {
    if (!this.enabled) return null;
    const { tenantId, slug } = this.tenant();
    if (typeof slug !== "string") return null;
    // An edge relays to the one domain its settings name: a tenant elsewhere (staging, a local
    // proof) would be relayed to a production socket that is not its own.
    if (wtUpstream(slug, this.inv) !== `wss://${slug}.${this.controlHost}/`) return null;
    const servers = webTransportServers(this.inv.servers).map((s) => ({ ...s, hasSecret: this.secrets.has(s.id) }));
    if (servers.length === 0) return null;
    const nowS = Math.floor(this.io.nowMs() / 1000);
    const [turnReadings, edgeReadings] = await Promise.all([this.io.turnReadings(), this.io.edgeReadings()]);
    const key = JSON.stringify([tenantId, memberId, Math.floor(nowS / DAY_SECONDS)]);
    const chosen = await chooseWebTransportRoute({ servers, turnReadings, edgeReadings, nowS, key });
    return chosen === null ? null : routeJson(chosen, slug, this.inv);
  }
}

/** The answer's shape: what the kernel's `WebTransportRoute` reads (citadel-workspace-types). */
export function routeJson(server, slug, inv = inventory) {
  return {
    relay_id: server.id,
    relay_host: server.host,
    url: wtSessionUrl(server.id, slug, inv),
    probe_url: wtProbeUrl(server.id, inv),
    // A Let's Encrypt certificate for the edge's own name (deploy/turn): the agent's and the
    // browser's ordinary roots trust it, so nothing is pinned.
    trust: { kind: "webpki" },
    label: server.label,
    region: server.region,
    country: server.country,
  };
}
