/**
 * Relay (TURN) credentials for a tenant's members: from our own servers (control/turn/pool.mjs),
 * from Cloudflare Realtime TURN (control/turn/cloudflare.mjs), or both.
 *
 * The workspace kernel inside the object decides who may ask (an enrolled member, not a guest);
 * it calls `mint(memberId)` through the host object the object passes it (server-wasm ice.rs).
 * This decides whether to mint and does it: the long-lived secrets are used here and nowhere
 * else, and only the short-lived credentials go back to the kernel, which sends them over the
 * member's encrypted session.
 *
 * Each answer is `{ice_servers, expires_at}` or `{unavailable: reason}`. Declining is never an
 * exception: nothing configured, a plan whose relay is used up, and a member asking too often are
 * all answers the member's agent handles by connecting without a relay.
 *
 * The answer is never empty: health checks may take a server out (control/turn/health.mjs), not all
 * of them. Cloudflare joins, last, while fewer than two of our own servers are known to work, and
 * answers alone when every one of them is known not to.
 */
import { isPaid, METERING } from "./plans.mjs";
import { UNAVAILABLE } from "./ice-reasons.mjs";
import { limitOf } from "./entitlement-limits.mjs";
import { CloudflareTurn, REFUSED, tlsOnly } from "./turn/cloudflare.mjs";
import { believed } from "./turn/health.mjs";
import { poolIceServers } from "./turn/pool.mjs";

export { UNAVAILABLE };

/** Our servers a fresh check must have found working before Cloudflare's is not worth adding. */
const ENOUGH_CONFIRMED = 2;

/**
 * Whether the tenant's plan still grants relay: a free plan has only what it includes and is
 * barred once that is used; a paid one is billed for relay beyond it (control/monitor.mjs).
 */
export function relayAllowed(limits, bytesIn) {
  if (limits.relay_unmetered === true) return true;
  // A trial is free-tier-sized until its subscription is active (entitlements v2 `trial_clamped`).
  if (isPaid(limits.tier) && limits.trial_clamped !== true) return true;
  const included = limitOf(limits, "relay_gb_included");
  return included === null || bytesIn < included * METERING.gb_bytes;
}

export class IceMinter {
  /**
   * `turn`: `{ttl, servers, cloudflare}` from http.mjs `turnConfig`.
   * `io`: `{fetch, nowMs, readings}`; `readings()` is the pool's health (turn/health.mjs).
   * `tenant()`: Promise of `{tenantId, limits, bytesIn}`, the object's enforced entitlements and this
   * period's metered relay (meter.mjs `relayBytes`: what its node relayed, TURN, and the edges' measure
   * of its datagram pairs), read when a mint is asked for.
   */
  constructor(turn, io, tenant) {
    this.ttl = turn.ttl;
    this.servers = turn.servers;
    this.cloudflare = turn.cloudflare === null ? null : new CloudflareTurn(turn.cloudflare, turn.ttl, io);
    this.io = io;
    this.tenant = tenant;
  }

  async mint(memberId) {
    if (this.servers.length === 0 && this.cloudflare === null) return { unavailable: UNAVAILABLE.notConfigured };
    const { tenantId, limits, bytesIn } = await this.tenant();
    if (!relayAllowed(limits, bytesIn)) return { unavailable: UNAVAILABLE.relayUsed };
    if (this.servers.length === 0) return this.#fromCloudflare(memberId);

    const now = Math.floor(this.io.nowMs() / 1000);
    const { usable, confirmed, allFailing } = believed(this.servers, await this.io.readings(), now);
    const expiresAt = now + this.ttl;
    const ours = await poolIceServers(usable, { tenantId, memberId, expiresAt });
    if (this.cloudflare === null || confirmed >= ENOUGH_CONFIRMED) return { ice_servers: ours, expires_at: expiresAt };
    const theirs = await this.cloudflare.mint(memberId);
    if (theirs.refused) return { ice_servers: ours, expires_at: expiresAt };
    if (allFailing) return theirs;
    // One expiry covers the whole answer, so it is the earlier of the two.
    return { ice_servers: [...ours, ...tlsOnly(theirs.ice_servers)], expires_at: Math.min(expiresAt, theirs.expires_at) };
  }

  /** Whether the plan still grants relay, as `mint` decides it: what a datagram pair asks (wt/pairs.mjs). */
  async allowed() {
    const { limits, bytesIn } = await this.tenant();
    return relayAllowed(limits, bytesIn);
  }

  async #fromCloudflare(memberId) {
    const answer = await this.cloudflare.mint(memberId);
    if (!answer.refused) return answer;
    return { unavailable: answer.refused === REFUSED.rateLimited ? UNAVAILABLE.rateLimited : UNAVAILABLE.failed };
  }
}
