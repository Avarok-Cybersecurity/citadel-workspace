/**
 * The tenant object's notifier (MultipathMessenger part 3.4, Web Push first): each device's push
 * subscription, scoped by (account, device), and the pending wake notice per device, both in the
 * object's SQLite storage so an evicted or redeployed object resumes them.
 *
 * `deposited()` is what a mailbox deposit calls for its recipient device; `acked()` what a device's
 * ack calls. The decisions are notifier-policy.mjs's; the push itself is the NotifyPath handed in
 * (web-push-notify.mjs, or NO_NOTIFY), carrying the notice sealed to the device's ML-KEM-768
 * wake key (wake-seal.mjs) inside the push service's P-256 layer. Backoffs ride the object's one
 * alarm, as a member of worker.mjs's `purges` (`purgeDue`, `purgeIfDue`).
 */
import { toBase64url } from "../sign-in-code.mjs";
import { acked, afterSend, deposited, sendableAt } from "./notifier-policy.mjs";
import { deviceIdRefusal, parseSubscription } from "./subscription.mjs";
import { deliverWakeNotices } from "./wake-delivery.mjs";

/** The most due notices one pass sends; the rest are due at once and run on the next alarm. */
export const PUSH_BATCH = 32;
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS push_targets (user_id TEXT NOT NULL, device_id TEXT NOT NULL, endpoint TEXT NOT NULL,
     p256dh BLOB NOT NULL, auth BLOB NOT NULL, wake_key BLOB NOT NULL, topic TEXT NOT NULL, last_sent_ms INTEGER, PRIMARY KEY (user_id, device_id))`,
  // up_to is a u64: stored as its decimal text, since SQLite's integer is signed and JS numbers are not exact past 2^53.
  // notice: the kernel's signed MailboxCatchUp for up_to, the only thing the push may carry.
  `CREATE TABLE IF NOT EXISTS push_pending (user_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to TEXT NOT NULL,
     expires_ms INTEGER NOT NULL, attempt INTEGER NOT NULL, due_ms INTEGER NOT NULL, notice BLOB NOT NULL, PRIMARY KEY (user_id, device_id))`,
  "CREATE INDEX IF NOT EXISTS push_pending_due ON push_pending (due_ms)",
  // The highest mailbox cursor told per device (a u64 as decimal text, like up_to): `firstTold`.
  "CREATE TABLE IF NOT EXISTS push_told (user_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to TEXT NOT NULL, PRIMARY KEY (user_id, device_id))",
];

const rowToPending = (r) =>
  r ? { up_to: BigInt(r.up_to), expires_ms: r.expires_ms, attempt: r.attempt, due_ms: r.due_ms, notice: new Uint8Array(r.notice) } : null;

/**
 * A pending row from before catch-ups were signed holds a bare cursor, which no push may carry any
 * more: the table goes, and with it pushes that would have been sent unsigned.
 */
function dropUnsignedPending(sql) {
  const columns = [...sql.exec("SELECT name FROM pragma_table_info('push_pending')")].map((c) => c.name);
  if (columns.length > 0 && !columns.includes("notice")) sql.exec("DROP TABLE push_pending");
}

export class TenantPush {
  /**
   * `notify`: a NotifyPath. `seal`: wake-seal.mjs `wakeSealPort`. `policy`: notifier-policy.mjs
   * `pushPolicy`. `maxDevices`: the most push targets one account may hold. `io`:
   * `{ subtle, nowMs, random }`.
   */
  constructor(sql, { notify, seal, policy, maxDevices, io }) {
    this.sql = sql;
    this.notify = notify;
    this.seal = seal;
    this.policy = policy;
    this.maxDevices = maxDevices;
    this.io = io;
  }

  load() {
    dropUnsignedPending(this.sql);
    for (const statement of SCHEMA) this.sql.exec(statement);
  }

  #pending(userId, deviceId) {
    return rowToPending(this.sql.exec("SELECT * FROM push_pending WHERE user_id = ? AND device_id = ?", userId, deviceId).toArray()[0]);
  }

  target(userId, deviceId) {
    const r = this.sql.exec("SELECT * FROM push_targets WHERE user_id = ? AND device_id = ?", userId, deviceId).toArray()[0];
    return r ? { ...r, p256dh: new Uint8Array(r.p256dh), auth: new Uint8Array(r.auth), wake_key: new Uint8Array(r.wake_key) } : null;
  }

  /** `userId`'s devices that can be pushed to, by id. */
  devicesOf(userId) {
    return this.sql.exec("SELECT device_id FROM push_targets WHERE user_id = ? ORDER BY device_id", userId).toArray().map((r) => r.device_id);
  }

  /** A push went to the device at `nowMs`: the per-device minimum interval runs from here. */
  sentTo(userId, deviceId, nowMs) {
    this.sql.exec("UPDATE push_targets SET last_sent_ms = ? WHERE user_id = ? AND device_id = ?", nowMs, userId, deviceId);
  }

  #write(userId, deviceId, pending) {
    if (pending === null) {
      this.sql.exec("DELETE FROM push_pending WHERE user_id = ? AND device_id = ?", userId, deviceId);
      return;
    }
    this.sql.exec(
      "INSERT OR REPLACE INTO push_pending (user_id, device_id, up_to, expires_ms, attempt, due_ms, notice) VALUES (?, ?, ?, ?, ?, ?, ?)",
      userId, deviceId, pending.up_to.toString(), pending.expires_ms, pending.attempt, pending.due_ms, pending.notice,
    );
  }

  /** Stores `subscription` for `userId`'s device `deviceId`, replacing that device's earlier one. `{registered: true}` or `{refused}`. */
  async register(userId, deviceId, subscription) {
    if (!this.notify.available) return { refused: "this workspace server does not send push notifications" };
    const badDevice = deviceIdRefusal(deviceId);
    if (badDevice) return { refused: badDevice };
    const parsed = parseSubscription(subscription);
    if (parsed.refused) return parsed;
    if (!(await this.seal.checkPublicKey(parsed.wakeKey))) return { refused: "the device's wake key is not an ML-KEM-768 public key" };
    const others = this.sql.exec("SELECT COUNT(*) AS n FROM push_targets WHERE user_id = ? AND device_id != ?", userId, deviceId).one().n;
    if (others >= this.maxDevices) return { refused: `an account may receive push notifications on at most ${this.maxDevices} devices` };
    const digest = await this.io.subtle.digest("SHA-256", new TextEncoder().encode(`${userId}\0${deviceId}`));
    const topic = toBase64url(new Uint8Array(digest).slice(0, 24));
    this.sql.exec(
      "INSERT OR REPLACE INTO push_targets (user_id, device_id, endpoint, p256dh, auth, wake_key, topic, last_sent_ms) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)",
      userId, deviceId, parsed.endpoint, parsed.p256dh, parsed.auth, parsed.wakeKey, topic,
    );
    return { registered: true };
  }

  /** Forgets the device's subscription and anything pending for it. */
  unregister(userId, deviceId) {
    this.sql.exec("DELETE FROM push_targets WHERE user_id = ? AND device_id = ?", userId, deviceId);
    this.#write(userId, deviceId, null);
  }

  /** Forgets every device's subscription of `userId`, and anything pending for them: the account is no longer a member. */
  forgetMember(userId) {
    this.sql.exec("DELETE FROM push_targets WHERE user_id = ?", userId);
    this.sql.exec("DELETE FROM push_pending WHERE user_id = ?", userId);
  }

  /**
   * An item was deposited in `deviceId`'s mailbox at cursor `upTo` (bigint), expiring at
   * `expiresMs`, from a `conversation` that is "direct" or "group"; `notice` (bytes) is the
   * kernel's signed MailboxCatchUp for it, sent as it is. Resolves to what was done:
   * "Scheduled" (sent at once if due), "NoTarget" (the device never subscribed: nothing can wake
   * it), or "GroupNotPushed".
   *
   * A message in a group is never pushed (owner decision), and this refusal is deliberate. An
   * invitation to a group may be, since 2026-12-10: its sender's agent deposits the same wake as
   * for a direct message, as "direct", so nothing here or at the push service can tell them apart
   * (citadel-multipath server/proto.rs `Conversation`).
   */
  async deposited({ userId, deviceId, conversation, upTo, expiresMs, notice }) {
    if (conversation === "group") return "GroupNotPushed";
    if (conversation !== "direct") throw new Error(`a deposit's conversation is "direct" or "group", not ${String(conversation)}`);
    if (this.target(userId, deviceId) === null) return "NoTarget";
    this.#write(userId, deviceId, deposited(this.#pending(userId, deviceId), { upTo, expiresMs, notice, nowMs: this.io.nowMs() }));
    await this.runDue(this.io.nowMs());
    return "Scheduled";
  }

  /**
   * Whether the deposit at `upTo` (bigint) in `userId`'s device `deviceId`'s mailbox is an item the
   * object was not told of yet, recording it if so. A sender's outbox deposits again until the
   * device acks, and a repeat answers with the first deposit's cursor: telling the notifier again
   * would push again, a reminder the policy rules out. A box's cursors only grow, so one at or
   * below the highest told is a repeat.
   */
  firstTold(userId, deviceId, upTo) {
    const badDevice = deviceIdRefusal(deviceId);
    if (badDevice) throw new Error(badDevice);
    if (typeof upTo !== "bigint") throw new Error("a mailbox cursor is a bigint");
    const told = this.sql.exec("SELECT up_to FROM push_told WHERE user_id = ? AND device_id = ?", userId, deviceId).toArray()[0];
    if (told !== undefined && BigInt(told.up_to) >= upTo) return false;
    this.sql.exec("INSERT OR REPLACE INTO push_told (user_id, device_id, up_to) VALUES (?, ?, ?)", userId, deviceId, upTo.toString());
    return true;
  }

  /** The device acked its mailbox up to `upTo`: a notice it covers is no longer pending. */
  acked({ userId, deviceId, upTo }) {
    this.#write(userId, deviceId, acked(this.#pending(userId, deviceId), upTo));
  }

  /** Sends every notice due at `nowMs`, at most PUSH_BATCH. */
  async runDue(nowMs) {
    const due = this.sql.exec("SELECT user_id, device_id FROM push_pending WHERE due_ms <= ? ORDER BY due_ms LIMIT ?", nowMs, PUSH_BATCH).toArray();
    for (const { user_id: userId, device_id: deviceId } of due) await this.#send(userId, deviceId, nowMs);
  }

  async #send(userId, deviceId, nowMs) {
    const pending = this.#pending(userId, deviceId);
    const target = this.target(userId, deviceId);
    if (pending === null || pending.due_ms > nowMs) return;
    if (target === null || nowMs > pending.expires_ms) return this.#write(userId, deviceId, null);
    const at = sendableAt(this.policy, target.last_sent_ms, nowMs);
    if (at > nowMs) return this.#write(userId, deviceId, { ...pending, due_ms: at });
    // Claimed before the await: a deposit or alarm arriving while the push is in flight finds it not due.
    this.#write(userId, deviceId, { ...pending, due_ms: pending.expires_ms + 1 });
    this.sentTo(userId, deviceId, nowMs);
    let outcome;
    try {
      const payload = await this.seal.wakeBinary(target.wake_key, pending.notice);
      // One topic per device: the push service replaces an undelivered catch-up with the newer one.
      outcome = await this.notify.notify(target, payload, { urgency: "high", topic: target.topic });
    } catch (e) {
      if (e?.down) return this.#write(userId, deviceId, null);
      const unavailable = e?.unavailable === true;
      console.warn(`[tenant] push failed${unavailable ? ", will send again after a backoff" : ", dropped"}: ${e?.message ?? e}`);
      outcome = unavailable ? { unavailable: { retryAfterMs: e.retryAfterMs ?? null } } : { refused: e?.message ?? String(e) };
    }
    if (outcome === "TargetGone") return this.unregister(userId, deviceId);
    // Re-read: a deposit during the send raised the cursor (a new message), an ack may have ended it.
    const next = afterSend(this.policy, this.#pending(userId, deviceId), pending.up_to, outcome, { nowMs, random: this.io.random });
    this.#write(userId, deviceId, next);
  }

  /**
   * What the node's kernel registers members' devices through (server-wasm `push.rs`): the VAPID
   * public key, or null when this deployment sends no push, register/unregister by member, and
   * forgetMember when the kernel removed or banned one. And what it delivers wake notices through
   * (server-wasm `wake.rs`): a member's devices, and one signed notice per device.
   */
  host() {
    return {
      key: () => (this.notify.available ? this.notify.publicKey : null),
      register: (memberId, deviceId, subscription) => this.register(memberId, deviceId, subscription),
      unregister: async (memberId, deviceId) => {
        const refused = deviceIdRefusal(deviceId);
        if (refused) return { refused };
        this.unregister(memberId, deviceId);
        return { unregistered: true };
      },
      forgetMember: async (memberId) => {
        this.forgetMember(memberId);
        return { forgotten: true };
      },
      devices: async (memberId) => ({ devices: this.devicesOf(memberId) }),
      notice: (memberId, kind, notices) => deliverWakeNotices(this, { userId: memberId, kind, notices, nowMs: this.io.nowMs() }),
    };
  }

  /** For the object's diagnostics: how many devices can be pushed to, and how many notices wait. */
  summary() {
    const count = (table) => this.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one().n;
    return { available: this.notify.available, targets: count("push_targets"), pending: count("push_pending") };
  }

  /** For the object's one alarm: when the next notice is due, or null. */
  purgeDue(_provisioned, _nowMs) {
    return this.sql.exec("SELECT MIN(due_ms) AS at FROM push_pending").one().at ?? null;
  }

  async purgeIfDue(nowMs, _provisioned) {
    try {
      await this.runDue(nowMs);
    } catch (e) {
      console.error(`[tenant] push pass failed: ${e?.stack ?? e}`);
    }
  }
}
