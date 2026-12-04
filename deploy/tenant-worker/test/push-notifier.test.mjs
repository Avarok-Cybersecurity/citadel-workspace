/**
 * The tenant object's notifier (control/push/tenant-push.mjs) in the real object under Miniflare:
 * a deposit for a subscribed device sends exactly one Web Push to its push service (answered by
 * helpers.mjs outbound()), the push decrypts on the device to the wake notice and nothing else,
 * further deposits coalesce into it, and the retry, ack, gone and rate-limit paths do what
 * part 3.4 says.
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserDecrypt, browserSubscription, vapidKeyOf } from "./push-helpers.mjs";
import { fetchNotice } from "../control/push/notice.mjs";
import { parseVapidKey, vapidPublicKey } from "../control/push/vapid.mjs";
import { toHex } from "../control/sign-in-code.mjs";
import { env } from "cloudflare:test";

const DAY = 24 * 60 * 60 * 1000;
const DEVICE = "device-aaaaaaaaaaaa";
const pushes = (calls) => calls.filter((c) => c.url.startsWith("https://fcm.googleapis.com/"));
const inObject = (object, fn) => runInDurableObject(object, (instance) => fn(instance));
const pendingOf = (object, user, device) =>
  inObject(object, (i) => i.push.sql.exec("SELECT up_to, attempt, due_ms FROM push_pending WHERE user_id = ? AND device_id = ?", user, device).toArray()[0] ?? null);

async function subscribed(stem, pushStatus = 201) {
  const { object } = await freeTenant(stem);
  const { calls } = outbound({ push: { status: pushStatus } });
  const device = await browserSubscription();
  const user = `alice-${crypto.randomUUID()}`;
  expect(await inObject(object, (i) => i.push.register(user, DEVICE, device.json))).toEqual({ registered: true });
  return { object, calls, device, user };
}

const deposit = (object, user, upTo, device = DEVICE) =>
  inObject(object, (i) => i.pushDeposited({ userId: user, deviceId: device, upTo, expiresMs: Date.now() + DAY }));

describe("a deposit for a subscribed device", () => {
  it("sends exactly one push, which the device decrypts to the wake notice and nothing more", async () => {
    const { object, calls, device, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    const sent = pushes(calls);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(device.json.endpoint);
    expect(sent[0].headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "86400", urgency: "high" });
    expect(vapidKeyOf(sent[0].headers.authorization)).toBe(vapidPublicKey(parseVapidKey(env.WEB_PUSH_VAPID_KEY)));
    expect(toHex(await browserDecrypt(device, sent[0].body))).toBe(toHex(fetchNotice(5n)));
  });

  it("coalesces: more deposits while one is pending raise its cursor and send nothing more", async () => {
    const { object, calls, device, user } = await subscribed("pn");
    for (const upTo of [5n, 6n, 7n, 8n]) await deposit(object, user, upTo);
    expect(pushes(calls)).toHaveLength(1);
    // Past the minimum interval (10 s) but before the retry: still one push, so this is
    // coalescing at work, not the rate limit.
    await inObject(object, (i) => i.push.runDue(Date.now() + 15_000));
    expect(pushes(calls)).toHaveLength(1);
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "8", attempt: 1 });
    // The retry (30 s +/-10% later) carries the raised cursor.
    await inObject(object, (i) => i.push.runDue(Date.now() + 40_000));
    const sent = pushes(calls);
    expect(sent).toHaveLength(2);
    expect(toHex(await browserDecrypt(device, sent[1].body))).toBe(toHex(fetchNotice(8n)));
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ attempt: 2 });
  });

  it("is not retried once the device acks past it", async () => {
    const { object, calls, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 5n }));
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    await inObject(object, (i) => i.push.runDue(Date.now() + DAY - 1));
    expect(pushes(calls)).toHaveLength(1);
  });

  it("keeps the notice pending when the device acks short of it", async () => {
    const { object, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 4n }));
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "5" });
  });

  it("rate-limits: a deposit right after an ack waits out the minimum interval, and the alarm is armed for it", async () => {
    const { object, calls, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 5n }));
    await deposit(object, user, 6n);
    expect(pushes(calls)).toHaveLength(1);
    const pending = await pendingOf(object, user, DEVICE);
    expect(pending.due_ms - Date.now()).toBeGreaterThan(5_000);
    const alarm = await runInDurableObject(object, (_i, state) => state.storage.getAlarm());
    expect(alarm).toBeLessThanOrEqual(pending.due_ms);
  });
});

describe("a deposit for a device that cannot be pushed to", () => {
  it("sends nothing when the device never subscribed, or another account's device of the same id did", async () => {
    const { object, calls, user } = await subscribed("pn");
    await deposit(object, user, 5n, "device-bbbbbbbbbbbb");
    await deposit(object, `mallory-${crypto.randomUUID()}`, 5n);
    expect(pushes(calls)).toHaveLength(0);
  });

  it("unregisters the device when its push service says the subscription is gone", async () => {
    const { object, calls, user } = await subscribed("pn", 410);
    await deposit(object, user, 5n);
    expect(pushes(calls)).toHaveLength(1);
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    expect(await inObject(object, (i) => i.push.sql.exec("SELECT COUNT(*) AS n FROM push_targets WHERE user_id = ?", user).one().n)).toBe(0);
    await deposit(object, user, 6n);
    await inObject(object, (i) => i.push.runDue(Date.now() + 15_000));
    expect(pushes(calls)).toHaveLength(1);
  });

  it("retries later when the push service fails for now", async () => {
    const { object, calls, user } = await subscribed("pn", 503);
    await deposit(object, user, 5n);
    expect(pushes(calls)).toHaveLength(1);
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "5", attempt: 1 });
  });
});

describe("registering a subscription", () => {
  it("refuses an endpoint that is not a browser push service, and malformed keys", async () => {
    const { object } = await freeTenant("pn");
    const good = (await browserSubscription()).json;
    const refusals = await inObject(object, async (i) => Promise.all([
      i.push.register("u", DEVICE, { ...good, endpoint: "https://evil.example/collect" }),
      i.push.register("u", DEVICE, { ...good, endpoint: "http://fcm.googleapis.com/fcm/send/x" }),
      i.push.register("u", DEVICE, { ...good, endpoint: "https://fcm.googleapis.com.evil.example/x" }),
      i.push.register("u", DEVICE, { ...good, keys: { ...good.keys, auth: "AAAA" } }),
      i.push.register("u", "short", good),
    ]));
    for (const r of refusals) expect(r.refused).toEqual(expect.any(String));
  });
});
