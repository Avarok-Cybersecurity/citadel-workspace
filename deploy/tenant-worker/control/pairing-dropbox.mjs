/**
 * The pairing drop box (docs/DEVICE-IDENTITY.md "Approving a new device"), as one Durable Object
 * holds it: a shard of the UI host's (control/pairing-shard.mjs) or a tenant's own (worker.mjs). Opaque
 * blobs -- offer, hello, grant, and for a handover done (the new primary's signed proof, which the
 * old primary needs before it deletes the root) -- passed between a new device that is not signed
 * in and one that is, under the SHA3-256 digest of the offer the QR code carries. The Worker checks the shape
 * of each request (control/pairing-routes.mjs); this decides what is stored and for how long.
 *
 * Each slot is written once for the digest's life (a read does not free it: what was answered
 * cannot be replaced), read once (the read deletes it), and everything for a digest is gone
 * PAIRING_TTL_MS after its first write: refused on read at once, removed by the object's alarm.
 *
 * Requests are counted per client address and per digest over a sliding minute, in memory, as
 * control/ice.mjs counts mints: an evicted object forgets them, and an object is evicted only when
 * nobody is calling it. The live digests are capped (`limits`), in all and, where the box serves
 * every workspace, per client address, so the object's storage is bounded and one caller cannot
 * fill it.
 *
 * Storage: `pair:index` (digest -> `{expires_ms, written}`, plus `from`, the address that began it,
 * only where that is capped) and one entry per held body, `pair:<digest>:<slot>`. All of it goes
 * with the pairing. Digests and addresses are never listed to a caller and never logged.
 */

export const PAIRING_SLOTS = ["offer", "hello", "grant", "done"];
export const PAIRING_TTL_MS = 10 * 60 * 1000;
/** Requests one digest may take in a minute, from anyone: one pairing's polling and its writes. */
export const PAIRING_PER_DIGEST_PER_MINUTE = 90;
/**
 * A box's caps. `requestsPerAddress`: a minute, from one client address; a device polls every two
 * seconds. Pairings held at once, past which a new digest is refused until one expires: `live` in
 * the box, `perAddress` from one client address (null: not counted, and the address is not kept).
 */
export const TENANT_BOX = { requestsPerAddress: 120, live: 256, perAddress: null };
/**
 * One of the 256 shards every workspace shares. A mobile carrier puts thousands of people behind
 * one address, so these are per shard, and pairings spread over the shards by their digests: at a
 * thousand pairings begun from one address in ten minutes a shard holds about 4 of the 16 places,
 * and a refused person's next code falls in another shard. Somebody choosing digests to fill a
 * shard needs 64 addresses to do it, and one address holds at most 4096 pairings in all shards.
 */
export const SHARD_BOX = { requestsPerAddress: 300, live: 1024, perAddress: 16 };

const MINUTE_MS = 60 * 1000;
const INDEX_KEY = "pair:index";
const bodyKey = (digest, slot) => `pair:${digest}:${slot}`;

const refused = (status, error, detail) => ({ status, error, detail });
const RATE_LIMITED = refused(429, "rate-limited", "too many pairing requests; try again in a minute");

export class PairingDropBox {
  constructor(storage, limits) {
    this.storage = storage;
    this.limits = limits;
    this.index = new Map();
    this.counts = new Map();
  }

  async load() {
    this.index = new Map(Object.entries((await this.storage.get(INDEX_KEY)) ?? {}));
  }

  /**
   * One request the Worker has already shaped: `{method: "PUT" | "GET", digest, slot, body?, address}`.
   * Answers `{status, body?}` or `{status, error, detail}`.
   */
  async serve({ method, digest, slot, body, address }, nowMs) {
    if (!this.#admit(`a:${address}`, this.limits.requestsPerAddress, nowMs) || !this.#admit(`d:${digest}`, PAIRING_PER_DIGEST_PER_MINUTE, nowMs)) {
      return RATE_LIMITED;
    }
    const entry = this.#live(digest, nowMs) ? this.index.get(digest) : null;
    if (entry === null) await this.#forget(digest);
    if (method === "PUT") return this.#put(digest, slot, body, entry, address, nowMs);
    return this.#take(digest, slot, entry);
  }

  async #put(digest, slot, body, entry, address, nowMs) {
    if (entry !== null && entry.written.includes(slot)) return refused(409, "already-written", "this slot has been written for this pairing");
    if (entry === null && this.#full(address)) return refused(429, "pairing-busy", "too many pairings are in progress; try again shortly");
    const next = entry ?? { expires_ms: nowMs + PAIRING_TTL_MS, written: [], ...(this.limits.perAddress === null ? {} : { from: address }) };
    this.index.set(digest, { ...next, written: [...next.written, slot] });
    await this.storage.put({ [bodyKey(digest, slot)]: body, [INDEX_KEY]: Object.fromEntries(this.index) });
    return { status: 201 };
  }

  async #take(digest, slot, entry) {
    if (entry === null) return refused(404, "not-found", "nothing is waiting here");
    const key = bodyKey(digest, slot);
    const body = await this.storage.get(key);
    if (body === undefined) return refused(404, "not-found", "nothing is waiting here");
    await this.storage.delete(key);
    return { status: 200, body };
  }

  /** Whether a new pairing from `address` would pass a cap. */
  #full(address) {
    const { live, perAddress } = this.limits;
    if (this.index.size >= live) return true;
    return perAddress !== null && [...this.index.values()].filter((entry) => entry.from === address).length >= perAddress;
  }

  /** Whether `digest` has a pairing that has not expired at `nowMs`. */
  #live(digest, nowMs) {
    const entry = this.index.get(digest);
    return entry !== undefined && entry.expires_ms > nowMs;
  }

  /** Removes everything held for `digest`, if anything is. */
  async #forget(digest) {
    if (!this.index.has(digest)) return;
    this.index.delete(digest);
    await this.storage.delete(PAIRING_SLOTS.map((slot) => bodyKey(digest, slot)));
    await this.storage.put(INDEX_KEY, Object.fromEntries(this.index));
  }

  /** Counts one request against `key`; false when the minute's allowance is spent. */
  #admit(key, perMinute, nowMs) {
    for (const [k, times] of this.counts) {
      const kept = times.filter((t) => nowMs - t < MINUTE_MS);
      if (kept.length) this.counts.set(k, kept);
      else this.counts.delete(k);
    }
    const recent = this.counts.get(key) ?? [];
    if (recent.length >= perMinute) return false;
    this.counts.set(key, [...recent, nowMs]);
    return true;
  }

  /** The earliest expiry among live pairings, or null: the object's alarm (worker.mjs `#arm`). */
  async purgeDue(_provisioned, _nowMs) {
    let due = null;
    for (const { expires_ms } of this.index.values()) if (due === null || expires_ms < due) due = expires_ms;
    return due;
  }

  /** Removes every pairing expired at `nowMs`. */
  async purgeIfDue(nowMs, _provisioned) {
    const expired = [...this.index].filter(([, entry]) => entry.expires_ms <= nowMs).map(([digest]) => digest);
    for (const digest of expired) await this.#forget(digest);
    if (expired.length) console.log(`[pairing] drop box: ${expired.length} expired pairing(s) removed`);
  }

  /** How many pairings are held, for the object's stats (never which). */
  summary() {
    return { live: this.index.size };
  }
}
