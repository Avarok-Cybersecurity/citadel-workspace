/**
 * The mailbox's wake-up in the real object under Miniflare (control/push/mailbox-wake.mjs, what the
 * node's kernel calls through server-wasm `mailbox.rs`): a deposit for a member wakes each device
 * the member registered once per batch, a burst coalesces into the newest cursor, an ack clears
 * what it covers on every device, and a group deposit pushes nothing (the owner's decision).
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserSubscription, deviceOpen } from "./push-helpers.mjs";
import { fetchNotice } from "../control/push/notice.mjs";
import { toHex } from "../control/sign-in-code.mjs";

const DAY = 24 * 60 * 60 * 1000;
const DEVICES = ["device-aaaaaaaaaaaa", "device-bbbbbbbbbbbb"];
const pushes = (calls) => calls.filter((c) => c.url.startsWith("https://fcm.googleapis.com/"));
const inObject = (object, fn) => runInDurableObject(object, (instance) => fn(instance));
const pending = (object, user) =>
  inObject(object, (i) => i.push.sql.exec("SELECT device_id, up_to FROM push_pending WHERE user_id = ? ORDER BY device_id", user).toArray());

/** A member with a push subscription on each of `devices`. */
async function member(devices = DEVICES) {
  const { object } = await freeTenant("mw");
  const { calls } = outbound({ push: { status: 201 } });
  const user = `bob-${crypto.randomUUID()}`;
  const subscriptions = [];
  for (const deviceId of devices) {
    const device = await browserSubscription();
    expect(await inObject(object, (i) => i.push.register(user, deviceId, device.json))).toEqual({ registered: true });
    subscriptions.push(device);
  }
  return { object, calls, user, subscriptions };
}

const deposited = (object, user, upTo, conversation = "direct") =>
  inObject(object, (i) => i.mailbox.deposited({ userId: user, conversation, upTo, expiresMs: Date.now() + DAY }));

describe("a mailbox deposit for a member", () => {
  it("wakes each of the member's devices once, with the notice for the deposit's cursor", async () => {
    const { object, calls, user, subscriptions } = await member();
    expect(await deposited(object, user, 5n)).toEqual(["Scheduled", "Scheduled"]);
    const sent = pushes(calls);
    expect(sent.map((c) => c.url).sort()).toEqual(subscriptions.map((d) => d.json.endpoint).sort());
    for (const device of subscriptions) {
      const push = sent.find((c) => c.url === device.json.endpoint);
      expect(toHex(await deviceOpen(device, push.body))).toBe(toHex(fetchNotice(5n)));
    }
  });

  it("coalesces a burst: one push per device, the newest cursor waiting for the next", async () => {
    const { object, calls, user } = await member();
    for (const upTo of [5n, 6n, 7n]) await deposited(object, user, upTo);
    expect(pushes(calls)).toHaveLength(2);
    expect(await pending(object, user)).toEqual(DEVICES.map((device_id) => ({ device_id, up_to: "7" })));
  });

  it("is cleared on every device by the member's ack", async () => {
    const { object, user } = await member();
    for (const upTo of [5n, 6n]) await deposited(object, user, upTo);
    await inObject(object, (i) => i.mailbox.acked({ userId: user, upTo: 6n }));
    expect(await pending(object, user)).toEqual([]);
  });

  it("pushes nothing for a group conversation, deliberately", async () => {
    const { object, calls, user } = await member();
    expect(await deposited(object, user, 5n, "group")).toEqual(["GroupNotPushed", "GroupNotPushed"]);
    expect(pushes(calls)).toHaveLength(0);
    expect(await pending(object, user)).toEqual([]);
  });

  it("wakes nobody for a member with no push subscription", async () => {
    const { object, calls, user } = await member([]);
    expect(await deposited(object, user, 5n)).toEqual([]);
    expect(pushes(calls)).toHaveLength(0);
  });
});
