/**
 * The inner layer of every push (citadel-wake-seal): the wake notice sealed to the device's
 * ML-KEM-768 key, so only that device's service worker opens it. The object runs the same binary
 * and loader the service worker does, vendored under citadel-workspaces/public/wake-seal/.
 */
import "../../../../citadel-workspaces/public/wake-seal/wake-seal.js";
import wasm from "../../../../citadel-workspaces/public/wake-seal/wake_seal.wasm";
import { toBase64url } from "../sign-in-code.mjs";

let instance = null;
const loaded = () => (instance ??= globalThis.CitadelWakeSeal.instantiate(wasm));

/** The sealing port tenant-push.mjs takes. `randomBytes(n)`: the object's CSPRNG. */
export function wakeSealPort(randomBytes) {
  return Object.freeze({
    publicKeyLength: 1184,
    async checkPublicKey(publicKey) {
      return (await loaded()).checkPublicKey(publicKey);
    },
    /**
     * The push's payload: `notice` sealed to the device's `publicKey`, as base64url text. Text
     * because that is what every delivery path carries intact, browsers' `PushMessageData.text()`
     * and the DevTools protocol's push delivery alike; the service worker decodes it.
     */
    async wakePayload(publicKey, notice) {
      const seal = await loaded();
      return new TextEncoder().encode(toBase64url(seal.seal(publicKey, notice, randomBytes(seal.SEAL_RANDOM_LEN))));
    },
    /**
     * A signed wake notice (v2) sealed to the device's `publicKey`, as bytes: base64url would add a
     * third, and the signature leaves no room for it (wake-notifications-decisions.md). The
     * service worker tells the two apart by the first byte, the seal's magic, which no base64url
     * character is.
     */
    async wakeBinary(publicKey, notice) {
      const seal = await loaded();
      return seal.seal(publicKey, notice, randomBytes(seal.SEAL_RANDOM_LEN));
    },
  });
}
