/**
 * The tenant object's notifier (control/push/tenant-push.mjs) in the real object under Miniflare:
 * a deposit for a subscribed device sends exactly one Web Push to its push service (answered by
 * helpers.mjs outbound()), the push decrypts on the device to the wake notice and nothing else,
 * a device is told once per batch and never reminded, a burst coalesces, and the backoff, ack,
 * gone, refused, group and rate-limit paths do what part 3.4 and the owner's decisions say.
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserDecrypt, browserSubscription, deviceOpen, fromBase64url, vapidKeyOf } from "./push-helpers.mjs";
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
  // Mutable: a test changes what the push service answers from then on.
  const push = { status: pushStatus };
  const { calls } = outbound({ push });
  const device = await browserSubscription();
  const user = `alice-${crypto.randomUUID()}`;
  expect(await inObject(object, (i) => i.push.register(user, DEVICE, device.json))).toEqual({ registered: true });
  return { object, calls, device, user, push };
}

const deposit = (object, user, upTo, device = DEVICE, conversation = "direct") =>
  inObject(object, (i) => i.pushDeposited({ userId: user, deviceId: device, conversation, upTo, expiresMs: Date.now() + DAY }));
const ALMOST_A_DAY = DAY - 1;

describe("a deposit for a subscribed device", () => {
  it("sends exactly one push, which the device decrypts to the wake notice and nothing more", async () => {
    const { object, calls, device, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    const sent = pushes(calls);
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(device.json.endpoint);
    expect(sent[0].headers).toMatchObject({ "content-encoding": "aes128gcm", ttl: "86400", urgency: "high" });
    expect(vapidKeyOf(sent[0].headers.authorization)).toBe(vapidPublicKey(parseVapidKey(env.WEB_PUSH_VAPID_KEY)));
    expect(toHex(await deviceOpen(device, sent[0].body))).toBe(toHex(fetchNotice(5n)));
  });

  it("seals the notice to the device's wake key inside the P-256 layer, so P-256 alone reveals nothing", async () => {
    const { object, calls, device, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    const payload = new TextDecoder().decode(await browserDecrypt(device, pushes(calls)[0].body));
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
    const inner = fromBase64url(payload);
    expect(inner[0]).toBe(0xc5);
    expect(toHex(inner)).not.toContain(toHex(fetchNotice(5n)));
    const stranger = await browserSubscription();
    await expect(deviceOpen({ ...device, wakeSecret: stranger.wakeSecret }, pushes(calls)[0].body)).rejects.toMatchObject({ code: "rejected" });
  });

  it("is never sent again however long the batch stays unread: no reminders", async () => {
    const { object, calls, user } = await subscribed("pn");
    expect(await deposit(object, user, 5n)).toBe("Scheduled");
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    await inObject(object, (i) => i.push.runDue(Date.now() + ALMOST_A_DAY));
    expect(pushes(calls)).toHaveLength(1);
    // Nothing of the notifier's asks the alarm to come back (other purges may).
    expect(await inObject(object, (i) => i.push.purgeDue(null, Date.now()))).toBeNull();
  });

  // A message's wake and a group invitation's are one deposit (the agent's tests_acks.rs holds them
  // equal), so what the push service sees must not vary between pushes for any other reason either.
  it("is the same size and shape as every other push to the device, so the push service learns nothing from one", async () => {
    const { object, calls, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 5n }));
    await deposit(object, user, 6n);
    await inObject(object, (i) => i.push.runDue(Date.now() + 15_000));
    const seen = pushes(calls).map(({ url, headers: { authorization: _signed, ...headers }, body }) => ({ url, headers, bytes: body.byteLength }));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toEqual(seen[0]);
  });

  it("coalesces a burst: messages within the minimum interval go out as one more push with the newest cursor", async () => {
    const { object, calls, device, user } = await subscribed("pn");
    for (const upTo of [5n, 6n, 7n, 8n]) await deposit(object, user, upTo);
    expect(pushes(calls)).toHaveLength(1);
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "8", attempt: 0 });
    await inObject(object, (i) => i.push.runDue(Date.now() + 15_000));
    const sent = pushes(calls);
    expect(sent).toHaveLength(2);
    expect(toHex(await deviceOpen(device, sent[1].body))).toBe(toHex(fetchNotice(8n)));
    await inObject(object, (i) => i.push.runDue(Date.now() + ALMOST_A_DAY));
    expect(pushes(calls)).toHaveLength(2);
  });

  it("drops a waiting notice once the device acks past it", async () => {
    const { object, calls, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await deposit(object, user, 6n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 6n }));
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    await inObject(object, (i) => i.push.runDue(Date.now() + ALMOST_A_DAY));
    expect(pushes(calls)).toHaveLength(1);
  });

  it("keeps a waiting notice when the device acks short of it", async () => {
    const { object, user } = await subscribed("pn");
    await deposit(object, user, 5n);
    await deposit(object, user, 6n);
    await inObject(object, (i) => i.push.acked({ userId: user, deviceId: DEVICE, upTo: 5n }));
    expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "6" });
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

  for (const status of [503, 429]) {
    it(`backs off while the push service answers ${status}, and stops once it takes the push`, async () => {
      const { object, calls, user, push } = await subscribed("pn", status);
      await deposit(object, user, 5n);
      expect(pushes(calls)).toHaveLength(1);
      expect(await pendingOf(object, user, DEVICE)).toMatchObject({ up_to: "5", attempt: 1 });
      await inObject(object, (i) => i.push.runDue(Date.now() + 15_000));
      expect(pushes(calls)).toHaveLength(1);
      push.status = 201;
      await inObject(object, (i) => i.push.runDue(Date.now() + 40_000));
      expect(pushes(calls)).toHaveLength(2);
      expect(await pendingOf(object, user, DEVICE)).toBeNull();
    });
  }

  it("drops a push the push service refuses for good, and does not send it again", async () => {
    const { object, calls, user } = await subscribed("pn", 403);
    await deposit(object, user, 5n);
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    await inObject(object, (i) => i.push.runDue(Date.now() + ALMOST_A_DAY));
    expect(pushes(calls)).toHaveLength(1);
  });
});

describe("a deposit from a group chat", () => {
  it("is never pushed, and nothing is kept for it", async () => {
    const { object, calls, user } = await subscribed("pn");
    expect(await deposit(object, user, 5n, DEVICE, "group")).toBe("GroupNotPushed");
    expect(await pendingOf(object, user, DEVICE)).toBeNull();
    expect(pushes(calls)).toHaveLength(0);
  });

  it("must say which kind of conversation it came from", async () => {
    const { object, user } = await subscribed("pn");
    await expect(deposit(object, user, 5n, DEVICE, null)).rejects.toThrow(/direct" or "group/);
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

  it("refuses a subscription without a valid ML-KEM-768 wake key: there is no plaintext fallback", async () => {
    const { object } = await freeTenant("pn");
    const { wakeKey: _dropped, ...noWakeKey } = (await browserSubscription()).json;
    const good = (await browserSubscription()).json;
    const notMlKem = btoa(String.fromCharCode(...new Uint8Array(1184).fill(0xff))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const refusals = await inObject(object, async (i) => [
      await i.push.register("u", DEVICE, noWakeKey),
      await i.push.register("u", DEVICE, { ...good, wakeKey: good.wakeKey.slice(0, 40) }),
      await i.push.register("u", DEVICE, { ...good, wakeKey: notMlKem }),
    ]);
    expect(refusals).toEqual([
      { refused: expect.stringMatching(/no ML-KEM-768 wake key/) },
      { refused: expect.stringMatching(/no ML-KEM-768 wake key/) },
      { refused: expect.stringMatching(/not an ML-KEM-768 public key/) },
    ]);
    expect(await inObject(object, (i) => i.push.summary().targets)).toBe(0);
  });
});
