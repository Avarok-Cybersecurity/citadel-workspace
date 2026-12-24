// @vitest-environment node
/**
 * The wake key in the app's push worker (public/push-sw.js with public/wake-seal/), real files in
 * a fake scope (sw-harness.ts): the worker makes the device's ML-KEM-768 key pair once, hands the
 * page only its public half, keeps the secret wrapped under a non-extractable key, and opens no
 * push that does not open with it: another key, altered, or no inner layer at all. Inside the
 * seal, only a notice a registered server signed for this browser's device, unexpired, reaches the
 * page: unsigned, forged, another device's or expired, it is no notice. Such a push still shows
 * the generic notification, carrying no notice and none of its text: WebKit revokes a
 * subscription whose push shows nothing (userVisibleOnly), so a drop would end push on iOS.
 */
import { describe, expect, it } from 'vitest';
import { WAKE_KEY_LENGTH, wakeKeyFrom } from '../wake-key';
import { FIXTURE_DEVICE, FIXTURE_OTHER_DEVICE, payload, registered, sealedPush, signed, tenantSeal, toBase64url, worker, type FakeWorker, type StoredRecord, type WakeSeal } from './sw-harness';

type KeyPair = ReturnType<WakeSeal['keypair']>;

const FETCH_7: Uint8Array = Uint8Array.of(0x01, 0x81, 0x82, 0x00, 0x81, 0x07);
const random = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

async function keyOf(sw: FakeWorker): Promise<Uint8Array> {
  return wakeKeyFrom(await sw.askWakeKey());
}

describe("the device's wake key", () => {
  it('is made once, and the page gets only its public half', async () => {
    const sw: FakeWorker = worker();
    const first: Uint8Array = await keyOf(sw);
    expect(first).toHaveLength(WAKE_KEY_LENGTH);
    expect(Array.from(await keyOf(sw))).toEqual(Array.from(first));
    expect(sw.stored.size).toBe(1);
  });

  it('keeps the secret encrypted under a key no script can read', async () => {
    const sw: FakeWorker = worker();
    await keyOf(sw);
    const record: StoredRecord = [...sw.stored.values()][0] as StoredRecord;
    expect(Object.keys(record).sort()).toEqual(['iv', 'publicKey', 'wrapKey', 'wrappedSecret']);
    expect(record.wrapKey.extractable).toBe(false);
    expect(record.wrappedSecret.byteLength).toBe(2400 + 16);
  });

  it('survives the worker restarting: a new worker over the same storage has the same key', async () => {
    const sw: FakeWorker = worker();
    const key: Uint8Array = await keyOf(sw);
    expect(Array.from(await keyOf(worker([], sw.stored)))).toEqual(Array.from(key));
  });
});

/** Shown, as every push must be, with the generic text only: no notice for the page, nothing of the payload. */
async function shownWithoutNotice(sw: FakeWorker, bytes: Uint8Array | null): Promise<string[]> {
  const before: number = sw.shown.length;
  await sw.fire('push', { data: bytes === null ? null : payload(bytes) });
  expect(sw.shown).toHaveLength(before + 1);
  expect(sw.shown[before].title).toBe('Citadel Workspaces');
  expect(sw.shown[before].options).toMatchObject({ body: 'Something new is waiting', tag: 'citadel-wake', renotify: true, data: { notice: null } });
  if (bytes !== null && bytes.length > 8) expect(JSON.stringify(sw.shown[before])).not.toContain(toBase64url(bytes));
  return sw.warnings;
}

describe('a push that is not a wake sealed to this device', () => {
  /** Shown, as every push must be, with the generic text only: no notice for the page, nothing of the payload. */
  async function unopened(sw: FakeWorker, bytes: Uint8Array | null): Promise<string[]> {
    return shownWithoutNotice(sw, bytes);
  }

  it('is not opened when sealed to another key', async () => {
    const sw: FakeWorker = worker();
    await keyOf(sw);
    const seal: WakeSeal = await tenantSeal();
    const stranger: KeyPair = seal.keypair(random(seal.KEYGEN_RANDOM_LEN));
    expect(await unopened(sw, seal.seal(stranger.publicKey, FETCH_7, random(32)))).toEqual([expect.stringMatching(/rejected/)]);
  });

  it('is not opened when altered', async () => {
    const sw: FakeWorker = worker();
    const seal: WakeSeal = await tenantSeal();
    const sealed: Uint8Array = seal.seal(await keyOf(sw), FETCH_7, random(32));
    sealed[sealed.length - 1] ^= 1;
    expect(await unopened(sw, sealed)).toEqual([expect.stringMatching(/rejected/)]);
  });

  it('is not opened when the inner layer is missing: a bare notice, text, or nothing', async () => {
    const sw: FakeWorker = worker();
    await keyOf(sw);
    await unopened(sw, FETCH_7);
    await unopened(sw, new TextEncoder().encode('From Mallory: the launch codes'));
    await unopened(sw, null);
    expect(sw.warnings).toEqual([expect.stringMatching(/not-sealed/), expect.stringMatching(/not-sealed/), expect.stringMatching(/not-sealed/)]);
  });

  it('is not opened by a device that has no wake key yet', async () => {
    const sw: FakeWorker = worker();
    const seal: WakeSeal = await tenantSeal();
    const someone: KeyPair = seal.keypair(random(seal.KEYGEN_RANDOM_LEN));
    expect(await unopened(sw, seal.seal(someone.publicKey, FETCH_7, random(32)))).toEqual([expect.stringMatching(/no-wake-key/)]);
  });
});

// Control: hand the page the opened bytes without CitadelWakeAnchors.verify (push-sw.js
// openedNotice) -> every case below reaches the page as a notice.
describe('a notice sealed to this device', () => {
  it('reaches the page when a registered server signed it for this device: a catch-up or a wake', async () => {
    for (const name of ['catchUp', 'wake'] as const) {
      const sw: FakeWorker = worker();
      await sw.fire('push', await sealedPush(await registered(sw), signed(name)));
      expect(sw.shown[0].options.data.notice).toBe(toBase64url(signed(name)));
    }
  });

  it('is no notice when unsigned, forged, for another device, or expired', async () => {
    for (const name of ['unsigned', 'forged', 'otherDevice', 'expired'] as const) {
      const sw: FakeWorker = worker();
      const sealed: { data: { arrayBuffer: () => ArrayBuffer } } = await sealedPush(await registered(sw), signed(name));
      expect(await shownWithoutNotice(sw, new Uint8Array(sealed.data.arrayBuffer()))).toEqual([expect.stringMatching(/unverified/)]);
    }
  });

  it('is no notice when this browser registered with no server, or the server trusted is another', async () => {
    const none: FakeWorker = worker();
    const key: Uint8Array = (await none.askWakeKey() as { publicKey: Uint8Array }).publicKey;
    const pushed: Uint8Array = new Uint8Array((await sealedPush(key, signed('catchUp'))).data.arrayBuffer());
    expect(await shownWithoutNotice(none, pushed)).toEqual([expect.stringMatching(/unverified/)]);
    const other: FakeWorker = worker();
    const otherKey: Uint8Array = (await other.askWakeKey() as { publicKey: Uint8Array }).publicKey;
    expect(await other.trust(FIXTURE_OTHER_DEVICE, signed('verifyingKey'))).toEqual({ ok: true });
    const forOther: Uint8Array = new Uint8Array((await sealedPush(otherKey, signed('catchUp'))).data.arrayBuffer());
    expect(await shownWithoutNotice(other, forOther)).toEqual([expect.stringMatching(/unverified/)]);
  });

  it('keeps an anchor only for a certified device id and a whole wake key', async () => {
    const sw: FakeWorker = worker();
    expect(await sw.trust('not-a-device', signed('verifyingKey'))).toEqual({ error: 'not a certified device id' });
    expect(await sw.trust(FIXTURE_DEVICE, new Uint8Array(32))).toEqual({ error: 'not a wake verifying key' });
    expect(sw.anchors.size).toBe(0);
  });
});

describe("the page's half", () => {
  it('reads a key, and refuses anything else as one', () => {
    expect(wakeKeyFrom({ publicKey: new Uint8Array(WAKE_KEY_LENGTH) })).toHaveLength(WAKE_KEY_LENGTH);
    expect(() => wakeKeyFrom({ error: 'IndexedDB is unavailable' })).toThrow(/IndexedDB is unavailable/);
    for (const other of [null, 'key', {}, { publicKey: new Uint8Array(32) }, { publicKey: Array(WAKE_KEY_LENGTH).fill(0) }]) {
      expect(() => wakeKeyFrom(other)).toThrow(/wake key/);
    }
  });
});
