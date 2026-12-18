/**
 * Cloudflare Realtime TURN: credentials bought from its API with a long-lived key that never
 * leaves here. The whole relay for a deployment without its own servers, and otherwise the last
 * thing tried (control/ice.mjs).
 */
export const turnEndpoint = (keyId) =>
  `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`;

/** Per member, over a sliding hour. A cached answer is not a mint and does not count. */
export const MINTS_PER_HOUR = 30;
const HOUR_MS = 3600 * 1000;
/** A member's credentials are handed out again until this fraction of their lifetime has passed. */
export const REFRESH_AT = 0.8;

/**
 * What a member's app calls a call relayed here, and its rank: below our own relays (priority 0 in
 * deploy/turn/inventory.json), so it wins only when they fail or are slower. Cloudflare's TURN is
 * anycast: a member reaches whichever of its locations is nearest to them, and nothing in the
 * answer says which. So the label says that, and no region or country (no flag) is given rather
 * than one guessed.
 */
export const CLOUDFLARE_IDENTITY = Object.freeze({ label: "Cloudflare (nearest)", region: null, country: null, priority: 10 });

/** Why `mint` gave nothing. */
export const REFUSED = { rateLimited: "rate-limited", failed: "failed" };

/** Cloudflare's answer as the kernel's `IceServer` list, or null for a shape it does not have. */
function iceServersOf(body) {
  const list = body?.iceServers;
  if (!Array.isArray(list) || list.length === 0) return null;
  const servers = [];
  for (const s of list) {
    const urls = typeof s?.urls === "string" ? [s.urls] : s?.urls;
    if (!Array.isArray(urls) || urls.length === 0 || !urls.every((u) => typeof u === "string")) return null;
    const text = (v) => (typeof v === "string" ? v : null);
    servers.push({ urls, username: text(s.username), credential: text(s.credential), ...CLOUDFLARE_IDENTITY });
  }
  return servers;
}

/** Only the TLS-on-443 URLs: what may follow our own servers without adding UDP waits (pool.mjs urlsFor). */
export const tlsOnly = (servers) =>
  servers.flatMap((s) => {
    const urls = s.urls.filter((u) => /^turns:[^?]+:443(\?|$)/.test(u));
    return urls.length ? [{ ...s, urls }] : [];
  });

export class CloudflareTurn {
  /** `key`: `{keyId, token}`; `ttl` in seconds; `io`: `{fetch, nowMs}`. */
  constructor(key, ttl, io) {
    this.key = key;
    this.ttl = ttl;
    this.io = io;
    this.cache = new Map();
    this.mints = new Map();
  }

  /** `{ice_servers, expires_at}` for a member, or `{refused}`. */
  async mint(memberId) {
    const now = this.io.nowMs();
    this.#prune(now);
    const cached = this.cache.get(memberId);
    if (cached && now < cached.refreshAt) return cached.answer;
    const recent = this.mints.get(memberId) ?? [];
    if (recent.length >= MINTS_PER_HOUR) return { refused: REFUSED.rateLimited };
    this.mints.set(memberId, [...recent, now]);

    const iceServers = await this.#generate();
    if (iceServers === null) return { refused: REFUSED.failed };
    const answer = { ice_servers: iceServers, expires_at: Math.floor(now / 1000) + this.ttl };
    this.cache.set(memberId, { answer, refreshAt: now + this.ttl * 1000 * REFRESH_AT, expiresAt: now + this.ttl * 1000 });
    return answer;
  }

  async #generate() {
    let response;
    try {
      response = await this.io.fetch(turnEndpoint(this.key.keyId), {
        method: "POST",
        headers: { authorization: `Bearer ${this.key.token}`, "content-type": "application/json" },
        body: JSON.stringify({ ttl: this.ttl }),
      });
    } catch (e) {
      console.error(`[tenant] TURN credential request failed: ${e?.message ?? e}`);
      return null;
    }
    const body = await response.json().catch(() => null);
    const servers = response.ok ? iceServersOf(body) : null;
    if (servers === null) console.error(`[tenant] TURN credential request answered ${response.status} with no usable iceServers`);
    return servers;
  }

  /** Forgets expired credentials and mints older than the window, so neither map grows. */
  #prune(now) {
    for (const [member, entry] of this.cache) if (entry.expiresAt <= now) this.cache.delete(member);
    for (const [member, times] of this.mints) {
      const kept = times.filter((t) => now - t < HOUR_MS);
      if (kept.length) this.mints.set(member, kept);
      else this.mints.delete(member);
    }
  }
}
