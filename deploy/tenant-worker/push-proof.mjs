/**
 * Push-registration proof: a real Citadel client registers a device for push through its tenant's
 * workspace server -- the Worker, the Durable Object, the wasm kernel (`RegisterPushTarget`), the
 * kernel's host (server-wasm push.rs) and the object's store (control/push/tenant-push.mjs) -- and
 * the object's diagnostics show the device stored.
 *
 *   PROOF_PORT=<port> node push-proof.mjs <persist-dir>
 *
 * The VAPID key is generated for this run, written to a dotenv file inside <persist-dir> (mode
 * 600) for `wrangler dev --env-file`, never printed, and deleted afterwards. No push is sent: a
 * deposit has no caller yet (the mailbox, R3), and the push path itself is held by
 * test/push-notifier.test.mjs.
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { check, client, DEV_OVERRIDES, provision, request, requestOnceEnrolled, secret, short, startWrangler, stats, stopWrangler, verdict } from "./proof-lib.mjs";
import { vapidPublicKey } from "./control/push/vapid.mjs";
import "../../citadel-workspaces/public/wake-seal/wake-seal.js";

const wakeSeal = await globalThis.CitadelWakeSeal.instantiate(readFileSync(new URL("../../citadel-workspaces/public/wake-seal/wake_seal.wasm", import.meta.url)));

const [persistTo] = process.argv.slice(2);
if (!persistTo) {
  console.error("usage: PROOF_PORT=<port> node push-proof.mjs <persist-dir>");
  process.exit(2);
}
const tenant = "push";
const username = `push${Date.now()}`;
const password = secret();
const results = [];
let wrangler = null;
let c = null;
const envFile = join(persistTo, "push-proof.env");

/** A browser-shaped subscription on Chromium's push service with a device wake key; its keys are never used to decrypt. */
async function subscription() {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const p256dh = Buffer.from(await crypto.subtle.exportKey("raw", pair.publicKey)).toString("base64url");
  const wake = wakeSeal.keypair(crypto.getRandomValues(new Uint8Array(wakeSeal.KEYGEN_RANDOM_LEN)));
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${secret()}`, p256dh, auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
    wake_key: Buffer.from(wake.publicKey).toString("base64url"),
  };
}

try {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const { kty, crv, d, x, y } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  writeFileSync(envFile, `WEB_PUSH_VAPID_KEY='${JSON.stringify({ kty, crv, d, x, y })}'\n`, { mode: 0o600 });
  wrangler = await startWrangler(persistTo, [...DEV_OVERRIDES, "--env-file", envFile]);
  await provision(tenant);
  c = await client(tenant);
  await c.register(username, password);
  await c.connect(username, password);
  const key = await requestOnceEnrolled(c, "GetPushKey");
  check(results, "a member is given this deployment's VAPID public key", key.PushKey?.application_server_key === vapidPublicKey({ x, y }), short(key));
  const deviceId = `proof-${secret()}`;
  const registered = await request(c, { RegisterPushTarget: { device_id: deviceId, ...(await subscription()) } });
  check(results, "the device's subscription is stored", registered.PushTargetRegistered?.device_id === deviceId, short(registered));
  check(results, "the object holds one push target", (await stats(tenant)).push?.targets === 1, short((await stats(tenant)).push));
  const refused = await request(c, { RegisterPushTarget: { device_id: deviceId, ...(await subscription()), endpoint: "https://collector.example/x" } });
  check(results, "an endpoint that is not a push service is refused with its reason", /not a known push service/.test(refused.PushUnavailable?.reason ?? ""), short(refused));
  const noWakeKey = await request(c, { RegisterPushTarget: { device_id: deviceId, ...(await subscription()), wake_key: "" } });
  check(results, "a device without an ML-KEM-768 wake key is refused: no plaintext notice", /wake key/.test(noWakeKey.PushUnavailable?.reason ?? ""), short(noWakeKey));
  const gone = await request(c, { UnregisterPushTarget: { device_id: deviceId } });
  check(results, "unregistering forgets it", gone.PushTargetUnregistered?.device_id === deviceId && (await stats(tenant)).push?.targets === 0, short(gone));
  await c.disconnect();
} catch (e) {
  check(results, "proof ran to completion", false, e?.stack ?? String(e));
} finally {
  if (c !== null) await c.shutdown().catch(() => {});
  if (wrangler !== null) await stopWrangler(wrangler);
  rmSync(envFile, { force: true });
}
process.exit(verdict("PUSH", results));
