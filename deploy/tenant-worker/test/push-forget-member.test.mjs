/**
 * `forgetMember` (control/push/tenant-push.mjs `host()`), which the kernel calls through
 * server-wasm `push.rs` when a member is removed or banned: every device target of that account
 * and anything pending for it goes, in the real object under Miniflare; nobody else's does.
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserSubscription, catchUp } from "./push-helpers.mjs";

const DAY = 24 * 60 * 60 * 1000;
const PHONE = "device-aaaaaaaaaaaa";
const LAPTOP = "device-bbbbbbbbbbbb";
const inObject = (object, fn) => runInDurableObject(object, (instance) => fn(instance));
const rows = (object, table, user) =>
  inObject(object, (i) => i.push.sql.exec(`SELECT device_id FROM ${table} WHERE user_id = ? ORDER BY device_id`, user).toArray().map((r) => r.device_id));

describe("forgetting a member who was removed", () => {
  it("forgets every device of that account and what was pending for it, and no one else's", async () => {
    const { object } = await freeTenant("pf");
    // A push service that keeps answering "try later", so each deposit leaves a notice pending.
    outbound({ push: { status: 503 } });
    const alice = `alice-${crypto.randomUUID()}`;
    const bob = `bob-${crypto.randomUUID()}`;
    for (const [user, device] of [[alice, PHONE], [alice, LAPTOP], [bob, PHONE]]) {
      const subscription = await browserSubscription();
      expect(await inObject(object, (i) => i.push.host().register(user, device, subscription.json))).toEqual({ registered: true });
      await inObject(object, (i) => i.pushDeposited({ userId: user, deviceId: device, conversation: "direct", upTo: 5n, expiresMs: Date.now() + DAY, notice: catchUp(5n) }));
    }
    expect(await rows(object, "push_pending", alice)).toEqual([PHONE, LAPTOP]);

    expect(await inObject(object, (i) => i.push.host().forgetMember(alice))).toEqual({ forgotten: true });

    expect(await rows(object, "push_targets", alice)).toEqual([]);
    expect(await rows(object, "push_pending", alice)).toEqual([]);
    expect(await rows(object, "push_targets", bob)).toEqual([PHONE]);
    expect(await rows(object, "push_pending", bob)).toEqual([PHONE]);
  });
});
