/**
 * Small secrets this browser keeps for itself, never as plaintext.
 *
 * Each is sealed with AES-GCM under a key generated here as NON-extractable, which IndexedDB keeps
 * as an opaque CryptoKey. Script on this origin can use the key, but nothing can read it out, copy
 * it to another browser or recover the secret from a disk image of the database alone. What the
 * secret is for is bound in as additional data, so one sealed for one purpose never opens as
 * another's.
 */
import { dbGet, dbPut, dbDelete } from './storage-utils';

/** Where sealed secrets and their keys live; IndexedDB in the browser. */
export interface SealedSecretStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
}

export const browserSealedSecrets: SealedSecretStorage = {
  get: (key: string): Promise<unknown> => dbGet<unknown>('keyValue', key),
  put: (key: string, value: unknown): Promise<void> => dbPut('keyValue', key, value),
  delete: (key: string): Promise<void> => dbDelete('keyValue', key),
};

/** One kind of secret: the key all of its kind are sealed under. `id` and `purpose` are per secret. */
export interface SealedSlot {
  readonly keyId: string;
  readonly id: string;
  readonly purpose: string;
}

export interface SealedRecord { iv: Uint8Array<ArrayBuffer>; sealed: ArrayBuffer }

const IV_BYTES: number = 12;
const AES_GCM: 'AES-GCM' = 'AES-GCM';
const boundTo = (slot: SealedSlot): Uint8Array<ArrayBuffer> => new TextEncoder().encode(slot.purpose);

// Structural, not instanceof: a value read back from IndexedDB, a worker or a
// test realm is not an instance of this realm's classes.
function isSealed(value: unknown): value is SealedRecord {
  const v: Partial<SealedRecord> = (value ?? {}) as Partial<SealedRecord>;
  return ArrayBuffer.isView(v.iv) && Object.prototype.toString.call(v.sealed) === '[object ArrayBuffer]';
}

function isKey(value: unknown): value is CryptoKey {
  return Object.prototype.toString.call(value) === '[object CryptoKey]';
}

async function sealingKey(storage: SealedSecretStorage, keyId: string): Promise<CryptoKey> {
  const held: unknown = await storage.get(keyId);
  if (isKey(held)) return held;
  const key: CryptoKey = await crypto.subtle.generateKey({ name: AES_GCM, length: 256 }, false, ['encrypt', 'decrypt']);
  await storage.put(keyId, key);
  return key;
}

/** Seals `secret` into `slot`. */
export async function sealSecret(storage: SealedSecretStorage, slot: SealedSlot, secret: Uint8Array): Promise<void> {
  const key: CryptoKey = await sealingKey(storage, slot.keyId);
  const iv: Uint8Array<ArrayBuffer> = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed: ArrayBuffer = await crypto.subtle.encrypt({ name: AES_GCM, iv, additionalData: boundTo(slot) }, key, Uint8Array.from(secret));
  const record: SealedRecord = { iv, sealed };
  await storage.put(slot.id, record);
}

/** The secret in `slot`, or null; one that will not open is forgotten. */
export async function openSecret(storage: SealedSecretStorage, slot: SealedSlot): Promise<Uint8Array | null> {
  const record: unknown = await storage.get(slot.id);
  const key: unknown = await storage.get(slot.keyId);
  if (!isSealed(record) || !isKey(key)) return null;
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: AES_GCM, iv: record.iv, additionalData: boundTo(slot) }, key, record.sealed));
  } catch {
    await storage.delete(slot.id);
    return null;
  }
}
