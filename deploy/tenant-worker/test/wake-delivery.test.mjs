/**
 * T7 (docs/plans/wake-notifications-flow-and-tests.md §6): a wake notice the kernel signed, one per
 * device, delivered by the tenant object (control/push/wake-delivery.mjs) through the host the
 * kernel calls (TenantPush `host()`, server-wasm `wake.rs`), in the real object under Miniflare.
 * Each device's push opens, on that device only, to exactly the bytes the kernel signed for it;
 * urgency follows the kind; no topic, so nothing replaces it; the per-device minimum interval
 * holds; a gone subscription is unregistered.
 */
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { freeTenant, outbound } from "./helpers.mjs";
import { browserDecrypt, browserSubscription, catchUp, deviceOpen } from "./push-helpers.mjs";
import { toHex } from "../control/sign-in-code.mjs";

const DAY = 24 * 60 * 60 * 1000;
const PHONE = "device-aaaaaaaaaaaa";
const LAPTOP = "device-bbbbbbbbbbbb";
const pushes = (calls) => calls.filter((c) => c.url.startsWith("https://fcm.googleapis.com/"));
const inObject = (object, fn) => runInDurableObject(object, (instance) => fn(instance));
/** Stand-ins for two signed notices: the object relays bytes and never reads them. */
const signed = (fill) => new Uint8Array(2650).fill(fill);

async function twoDevices(stem, pushStatus = 201) {
  const { object } = await freeTenant(stem);
  const { calls } = outbound({ push: { status: pushStatus } });
  const user = `bob-${crypto.randomUUID()}`;
  const devices = {};
  for (const id of [PHONE, LAPTOP]) {
    devices[id] = await browserSubscription();
    expect(await inObject(object, (i) => i.push.host().register(user, id, devices[id].json))).toEqual({ registered: true });
  }
  return { object, calls, user, devices };
}

const send = (object, user, kind, notices) => inObject(object, (i) => i.push.host().notice(user, kind, notices));
const bothNotices = [{ deviceId: PHONE, notice: signed(1) }, { deviceId: LAPTOP, notice: signed(2) }];

describe("a signed wake notice", () => {
  it("lists only the member's own subscribed devices", async () => {
    const { object, user } = await twoDevices("wd");
    expect(await inObject(object, (i) => i.push.host().devices(user))).toEqual({ devices: [PHONE, LAPTOP] });
    expect(await inObject(object, (i) => i.push.host().devices(`carol-${crypto.randomUUID()}`))).toEqual({ devices: [] });
  });

  it("reaches each device sealed to that device's key, as bytes, and opens there to exactly what was signed for it", async () => {
    const { object, calls, user, devices } = await twoDevices("wd");
    expect(await send(object, user, "Call", bothNotices)).toEqual({ sent: 2, noTarget: 0, tooSoon: 0, gone: 0, failed: 0 });
    const sent = pushes(calls);
    expect(sent.map((c) => c.url)).toEqual([devices[PHONE].json.endpoint, devices[LAPTOP].json.endpoint]);
    expect(toHex(await deviceOpen(devices[PHONE], sent[0].body))).toBe(toHex(signed(1)));
    expect(toHex(await deviceOpen(devices[LAPTOP], sent[1].body))).toBe(toHex(signed(2)));
    // Bytes, not base64url: the seal's magic first, which no base64url character is.
    expect((await browserDecrypt(devices[PHONE], sent[0].body))[0]).toBe(0xc5);
    await expect(deviceOpen({ ...devices[PHONE], wakeSecret: devices[LAPTOP].wakeSecret }, sent[0].body)).rejects.toMatchObject({ code: "rejected" });
  });

  for (const [kind, urgency] of [["Basic", "normal"], ["Persistent", "high"], ["Call", "high"]]) {
    it(`is pushed with ${urgency} urgency for ${kind}, and no topic, so nothing replaces it`, async () => {
      const { object, calls, user } = await twoDevices("wd");
      await send(object, user, kind, bothNotices.slice(0, 1));
      const [push] = pushes(calls);
      expect(push.headers.urgency).toBe(urgency);
      expect(push.headers).not.toHaveProperty("topic");
    });
  }

  it("is refused for a kind there is not", async () => {
    const { object, user } = await twoDevices("wd");
    await expect(send(object, user, "Loud", bothNotices)).rejects.toThrow(/Basic, Persistent or Call/);
  });

  it("skips a device pushed to moments ago, and one that never subscribed", async () => {
    const { object, calls, user } = await twoDevices("wd");
    await inObject(object, (i) => i.pushDeposited({ userId: user, deviceId: PHONE, conversation: "direct", upTo: 5n, expiresMs: Date.now() + DAY, notice: catchUp(5n) }));
    expect(pushes(calls)).toHaveLength(1);
    const notices = [...bothNotices, { deviceId: "device-cccccccccccc", notice: signed(3) }];
    expect(await send(object, user, "Basic", notices)).toEqual({ sent: 1, noTarget: 1, tooSoon: 1, gone: 0, failed: 0 });
    expect(pushes(calls).map((c) => c.headers.urgency)).toEqual(["high", "normal"]);
  });

  it("unregisters a device whose push service says the subscription is gone", async () => {
    const { object, user } = await twoDevices("wd", 410);
    expect(await send(object, user, "Basic", bothNotices)).toEqual({ sent: 0, noTarget: 0, tooSoon: 0, gone: 2, failed: 0 });
    expect(await inObject(object, (i) => i.push.host().devices(user))).toEqual({ devices: [] });
  });

  it("is refused rather than cut when, sealed, it would not fit one push", async () => {
    const { object, user } = await twoDevices("wd");
    // The seal adds 1106 bytes (header 2, ML-KEM-768 ciphertext 1088, tag 16).
    const fits = 3993 - 1106;
    expect(await send(object, user, "Basic", [{ deviceId: PHONE, notice: new Uint8Array(fits) }])).toMatchObject({ sent: 1 });
    await expect(send(object, user, "Basic", [{ deviceId: LAPTOP, notice: new Uint8Array(fits + 1) }])).rejects.toThrow(/at most 3993/);
  });
});
