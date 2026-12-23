/**
 * The mailbox's wake-up in the real object under Miniflare (control/push/mailbox-wake.mjs, what the
 * node's kernel calls through server-wasm `mailbox.rs`): a deposit wakes the device whose mailbox it
 * went to, once per batch, a burst coalesces into the newest cursor, a repeat of a deposit wakes
 * nobody, an ack clears what it covers, and a group deposit pushes nothing (the owner's decision).
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserSubscription, catchUp, deviceOpen } from "./push-helpers.mjs";
import { toHex } from "../control/sign-in-code.mjs";

const DAY = 24 * 60 * 60 * 1000;
// Certified device ids, as server-wasm `mailbox.rs` and the page's push registration both write them.
const PHONE = "ab".repeat(16);
const LAPTOP = "cd".repeat(16);
const pushes = (calls) => calls.filter((c) => c.url.startsWith("https://fcm.googleapis.com/"));
const inObject = (object, fn) => runInDurableObject(object, (instance) => fn(instance));
const pending = (object, user) =>
  inObject(object, (i) => i.push.sql.exec("SELECT device_id, up_to FROM push_pending WHERE user_id = ? ORDER BY device_id", user).toArray());

/** A member with a push subscription on each of `devices`. */
async function member(devices = [PHONE, LAPTOP]) {
  const { object } = await freeTenant("mw");
  const { calls } = outbound({ push: { status: 201 } });
  const user = `bob-${crypto.randomUUID()}`;
  const subscriptions = {};
  for (const deviceId of devices) {
    const device = await browserSubscription();
    expect(await inObject(object, (i) => i.push.register(user, deviceId, device.json))).toEqual({ registered: true });
    subscriptions[deviceId] = device;
  }
  return { object, calls, user, subscriptions };
}

const deposited = (object, user, upTo, { deviceId = PHONE, conversation = "direct" } = {}) =>
  inObject(object, (i) => i.mailbox.deposited({ userId: user, deviceId, conversation, upTo, expiresMs: Date.now() + DAY, notice: catchUp(upTo) }));

describe("a mailbox deposit for a member's device", () => {
  // Control: fan the deposit out to every device the member registered (the pre-R5 rule) -> the
  // laptop, whose mailbox holds nothing, is pushed too.
  it("wakes that device alone, with the notice for the deposit's cursor", async () => {
    const { object, calls, user, subscriptions } = await member();
    expect(await deposited(object, user, 5n)).toBe("Scheduled");
    const sent = pushes(calls);
    expect(sent.map((c) => c.url)).toEqual([subscriptions[PHONE].json.endpoint]);
    expect(toHex(await deviceOpen(subscriptions[PHONE], sent[0].body))).toBe(toHex(catchUp(5n)));
  });

  it("coalesces a burst: one push, the newest cursor waiting for the next", async () => {
    const { object, calls, user } = await member();
    for (const upTo of [5n, 6n, 7n]) await deposited(object, user, upTo);
    expect(pushes(calls)).toHaveLength(1);
    expect(await pending(object, user)).toEqual([{ device_id: PHONE, up_to: "7" }]);
  });

  // Control: drop the `firstTold` check in mailbox-wake.mjs -> the repeat is pending again and is
  // pushed once the minimum interval passes: a reminder every time the sender's outbox retries.
  it("wakes nobody for a repeat of a deposit it was told of, the sender's outbox retrying", async () => {
    const { object, calls, user } = await member();
    expect(await deposited(object, user, 5n)).toBe("Scheduled");
    expect(await deposited(object, user, 5n)).toBe("Repeat");
    expect(await deposited(object, user, 4n)).toBe("Repeat");
    expect(pushes(calls)).toHaveLength(1);
    expect(await pending(object, user)).toEqual([]);
  });

  it("tells a cursor in one device's mailbox apart from the same cursor in another's", async () => {
    const { object, calls, user } = await member();
    expect(await deposited(object, user, 5n)).toBe("Scheduled");
    expect(await deposited(object, user, 5n, { deviceId: LAPTOP })).toBe("Scheduled");
    expect(pushes(calls)).toHaveLength(2);
  });

  it("is cleared by the device's ack", async () => {
    const { object, user } = await member();
    for (const upTo of [5n, 6n]) await deposited(object, user, upTo);
    await inObject(object, (i) => i.mailbox.acked({ userId: user, deviceId: PHONE, upTo: 6n }));
    expect(await pending(object, user)).toEqual([]);
  });

  it("pushes nothing for a group conversation, deliberately", async () => {
    const { object, calls, user } = await member();
    expect(await deposited(object, user, 5n, { conversation: "group" })).toBe("GroupNotPushed");
    expect(pushes(calls)).toHaveLength(0);
    expect(await pending(object, user)).toEqual([]);
  });

  it("wakes nobody for a device with no push subscription", async () => {
    const { object, calls, user } = await member([LAPTOP]);
    expect(await deposited(object, user, 5n)).toBe("NoTarget");
    expect(pushes(calls)).toHaveLength(0);
  });
});

// Control: skip `dropUnsignedPending` in tenant-push.mjs `load` -> the old table stays, with
// cursors and no signed catch-up, and the next send has nothing it may carry.
describe("a pending table from before catch-ups were signed", () => {
  it("is dropped on load, so nothing unsigned is ever sent", async () => {
    const { object } = await freeTenant("mw");
    const columns = await inObject(object, (i) => {
      i.push.sql.exec("DROP TABLE push_pending");
      i.push.sql.exec(`CREATE TABLE push_pending (user_id TEXT NOT NULL, device_id TEXT NOT NULL, up_to TEXT NOT NULL,
        expires_ms INTEGER NOT NULL, attempt INTEGER NOT NULL, due_ms INTEGER NOT NULL, PRIMARY KEY (user_id, device_id))`);
      i.push.sql.exec("INSERT INTO push_pending VALUES ('bob', ?, '5', ?, 0, 0)", PHONE, Date.now() + DAY);
      i.push.load();
      return [...i.push.sql.exec("SELECT name FROM pragma_table_info('push_pending')")].map((c) => c.name);
    });
    expect(columns).toContain("notice");
    expect(await pending(object, "bob")).toEqual([]);
  });
});
