/**
 * A datagram pair for two members, on a relay's WebTransport edge (deploy/wt-edge `/p/<token>`):
 * one seat's token per request. The workspace kernel decides who may ask, as for TURN credentials:
 * both members eligible, the requester authenticated by its session, the two ordered by the kernel
 * into `first` and `second` with the requester's `seat`. It calls `pair(request)` on the host
 * object (server-wasm ice.rs); this checks the relay allowance and the member's rate, chooses the
 * relay, and mints. Nothing is stored: the pair's id is derived (pair-token.mjs), so asking again
 * with the relay named is the renewal, and the other member, asking with the opener's nonce and
 * relay, gets the other seat of the same pair.
 *
 * Each answer is `{relay_id, url, expires_at, renew_by}` or `{unavailable: reason}`; the URL holds
 * the token and is a credential. The mint knows no purpose: whether VPN traffic may use a pair is
 * the path policy's, held at the two ends (docs/plans/vpn decision 8).
 */
import { WT } from "../../../turn/limits.mjs";
import { wtHost } from "../../../turn/wt-host.mjs";
import { UNAVAILABLE } from "../ice-reasons.mjs";
import { OAuthRateLimit } from "../tenant-oauth.mjs";
import { workspaceTag } from "../turn/pool.mjs";
import { choosePairRelay } from "./choose.mjs";
import { inventory, webTransportServers } from "./inventory.mjs";
import { mintPairToken, pairId } from "./pair-token.mjs";

const DAY_SECONDS = 86400;
/** A member's pair requests a minute: renewals of a dozen pairs, and openings, with room. */
const PAIRS_PER_MINUTE = 30;
const NONCE = /^[0-9a-f]{32}$/;
export const PAIR_UNAVAILABLE = Object.freeze({
  off: "this workspace offers no relay pairs",
  none: "no relay can hold a pair now",
  rateLimited: "too many pair requests; try again in a minute",
});

const bytes = (hex) => Uint8Array.from(hex.match(/../g), (h) => Number.parseInt(h, 16));

/** The request as the kernel sends it, or an error: the kernel never sends anything else. */
function checked({ member_id: memberId, first, second, seat, nonce, relay_id: named }) {
  const text = (v) => typeof v === "string" && v.length > 0;
  if (!text(first) || !text(second) || first === second) throw new Error("a pair is two different members");
  if (seat !== 0 && seat !== 1) throw new Error("a pair's seat is 0 or 1");
  if (memberId !== (seat === 0 ? first : second)) throw new Error("the requester holds the seat it asks for");
  if (!NONCE.test(nonce ?? "")) throw new Error("a pair's nonce is 32 lowercase hex digits");
  if (named !== null && !text(named)) throw new Error("a pair's relay is named or null");
  return { memberId, first, second, seat, nonce, named };
}

export class WtPairs {
  /**
   * `cfg`: config's `{wtRoutes, edgeSecrets}`. `io`: `{nowMs, turnReadings, edgeReadings,
   * relayAllowed}`, the last the object's relay allowance with pair bytes metered (ice.mjs).
   * `tenant()`: `{tenantId}`. `inv` is deploy/turn/inventory.json unless a test names another.
   */
  constructor(cfg, io, tenant, inv = inventory) {
    this.enabled = cfg.wtRoutes;
    this.secrets = cfg.edgeSecrets;
    this.io = io;
    this.tenant = tenant;
    this.inv = inv;
    this.rate = new OAuthRateLimit(PAIRS_PER_MINUTE, 60_000);
  }

  async mint(request) {
    const { memberId, first, second, seat, nonce, named } = checked(request);
    if (!this.enabled) return { unavailable: PAIR_UNAVAILABLE.off };
    const nowMs = this.io.nowMs();
    if (!this.rate.admits(memberId, nowMs)) return { unavailable: PAIR_UNAVAILABLE.rateLimited };
    if (!(await this.io.relayAllowed())) return { unavailable: UNAVAILABLE.relayUsed };
    const { tenantId } = this.tenant();
    const nowS = Math.floor(nowMs / 1000);
    const servers = webTransportServers(this.inv.servers).map((s) => ({ ...s, hasSecret: this.secrets.has(s.id) }));
    const [turnReadings, edgeReadings] = await Promise.all([this.io.turnReadings(), this.io.edgeReadings()]);
    const key = JSON.stringify([tenantId, first, second, nonce]);
    const relay = await choosePairRelay({ servers, turnReadings, edgeReadings, nowS, key, named });
    if (relay === null) return { unavailable: PAIR_UNAVAILABLE.none };
    const edgeSecret = this.secrets.get(relay.id);
    const expires = nowS + WT.pairTokenSeconds;
    const token = await mintPairToken({
      edgeSecret,
      relayId: relay.id,
      pair: await pairId({ edgeSecret, tenantId, first, second, nonce }),
      side: seat,
      expires,
      tag: bytes(await workspaceTag(edgeSecret, tenantId, Math.floor(expires / DAY_SECONDS))),
      bytesPerSecond: WT.pairBytesPerSecond,
    });
    return { relay_id: relay.id, url: `https://${wtHost(this.inv, relay.id)}/p/${token}`, expires_at: expires, renew_by: expires - WT.pairRenewBeforeSeconds };
  }
}
