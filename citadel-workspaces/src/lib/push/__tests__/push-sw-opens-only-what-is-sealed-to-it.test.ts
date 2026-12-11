// @vitest-environment node
/**
 * The wake key in the app's push worker (public/push-sw.js with public/wake-seal/), real files in
 * a fake scope (sw-harness.ts): the worker makes the device's ML-KEM-768 key pair once, hands the
 * page only its public half, keeps the secret wrapped under a non-extractable key, and opens no
 * push that does not open with it: another key, altered, or no inner layer at all. Such a push
 * still shows the generic notification, carrying no notice and none of its text: WebKit revokes a
 * subscription whose push shows nothing (userVisibleOnly), so a drop would end push on iOS.
 */
import { describe, expect, it } from 'vitest';
import { WAKE_KEY_LENGTH, wakeKeyFrom } from '../wake-key';
import { tenantSeal, textPayload, toBase64url, worker, type FakeWorker, type StoredRecord, type WakeSeal } from './sw-harness';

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

describe('a push that is not a wake sealed to this device', () => {
  /** Shown, as every push must be, with the generic text only: no notice for the page, nothing of the payload. */
  async function unopened(sw: FakeWorker, text: string | null): Promise<string[]> {
    const before: number = sw.shown.length;
    await sw.fire('push', { data: text === null ? null : textPayload(text) });
    expect(sw.shown).toHaveLength(before + 1);
    expect(sw.shown[before].title).toBe('Citadel Workspaces');
    expect(sw.shown[before].options).toMatchObject({ body: 'Something new is waiting', tag: 'citadel-wake', renotify: false, data: { notice: null } });
    if (text !== null) expect(JSON.stringify(sw.shown[before])).not.toContain(text);
    return sw.warnings;
  }

  it('is not opened when sealed to another key', async () => {
    const sw: FakeWorker = worker();
    await keyOf(sw);
    const seal: WakeSeal = await tenantSeal();
    const stranger: KeyPair = seal.keypair(random(seal.KEYGEN_RANDOM_LEN));
    expect(await unopened(sw, toBase64url(seal.seal(stranger.publicKey, FETCH_7, random(32))))).toEqual([expect.stringMatching(/rejected/)]);
  });

  it('is not opened when altered', async () => {
    const sw: FakeWorker = worker();
    const seal: WakeSeal = await tenantSeal();
    const sealed: Uint8Array = seal.seal(await keyOf(sw), FETCH_7, random(32));
    sealed[sealed.length - 1] ^= 1;
    expect(await unopened(sw, toBase64url(sealed))).toEqual([expect.stringMatching(/rejected/)]);
  });

  it('is not opened when the inner layer is missing: a bare notice, text, or nothing', async () => {
    const sw: FakeWorker = worker();
    await keyOf(sw);
    await unopened(sw, toBase64url(FETCH_7));
    await unopened(sw, 'From Mallory: the launch codes');
    await unopened(sw, null);
    expect(sw.warnings).toEqual([expect.stringMatching(/not-sealed/), expect.stringMatching(/not-sealed/), expect.stringMatching(/not-sealed/)]);
  });

  it('is not opened by a device that has no wake key yet', async () => {
    const sw: FakeWorker = worker();
    const seal: WakeSeal = await tenantSeal();
    const someone: KeyPair = seal.keypair(random(seal.KEYGEN_RANDOM_LEN));
    expect(await unopened(sw, toBase64url(seal.seal(someone.publicKey, FETCH_7, random(32))))).toEqual([expect.stringMatching(/no-wake-key/)]);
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
