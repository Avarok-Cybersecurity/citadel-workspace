/**
 * Web Push configuration (control/push/config.mjs): every var is required (no default), and a
 * deployment without the VAPID secret sends nothing and says so (NO_NOTIFY), rather than pushing
 * with some other key or pretending to.
 */
import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { objectPush, pushConfig } from "../control/push/config.mjs";
import { NO_NOTIFY } from "../control/push/web-push-notify.mjs";
import { productionEnv } from "./helpers.mjs";

const VARS = ["WEB_PUSH_BACKOFF_SECONDS", "WEB_PUSH_JITTER", "WEB_PUSH_MIN_INTERVAL_SECONDS", "WEB_PUSH_TTL_SECONDS", "WEB_PUSH_MAX_DEVICES_PER_ACCOUNT", "PUBLIC_ORIGIN"];

describe("push configuration", () => {
  it("is production's wrangler.toml as shipped", () => {
    const cfg = pushConfig(productionEnv({ WEB_PUSH_VAPID_KEY: env.WEB_PUSH_VAPID_KEY }));
    expect(cfg.policy.backoffMs).toEqual([30_000, 120_000, 600_000, 3_600_000]);
    expect(cfg).toMatchObject({ ttlSeconds: 86400, maxDevices: 10, subject: "https://work.avarok.net" });
  });

  it("has no default for any var", () => {
    for (const name of VARS) expect(() => pushConfig({ ...productionEnv(), [name]: undefined }), name).toThrow(`${name} is not set`);
  });

  it("refuses nonsense", () => {
    expect(() => pushConfig(productionEnv({ WEB_PUSH_BACKOFF_SECONDS: "30,0" }))).toThrow(/push backoff/);
    expect(() => pushConfig(productionEnv({ WEB_PUSH_JITTER: "1" }))).toThrow(/jitter/);
    expect(() => pushConfig(productionEnv({ WEB_PUSH_MAX_DEVICES_PER_ACCOUNT: "0" }))).toThrow(/MAX_DEVICES/);
    expect(() => pushConfig(productionEnv({ WEB_PUSH_VAPID_KEY: "{}" }))).toThrow(/private JWK/);
  });

  it("without the VAPID secret, is NO_NOTIFY: a device asking to subscribe is told, and a notify fails as down", async () => {
    const push = objectPush(null, productionEnv({ WEB_PUSH_VAPID_KEY: undefined }));
    expect(push.notify).toBe(NO_NOTIFY);
    expect(await push.register("u", "device-aaaaaaaaaaaa", {})).toEqual({ refused: expect.stringMatching(/does not send push/) });
    await expect(NO_NOTIFY.notify()).rejects.toMatchObject({ down: true });
  });
});
