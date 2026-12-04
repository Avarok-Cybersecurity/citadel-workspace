/**
 * This browser's push device id: random, made once, kept in IndexedDB. The server keys a push
 * subscription by (account, device id), so one browser re-subscribing replaces its own entry
 * rather than adding another. Not a secret; it only names a subscription.
 */

export const DEVICE_ID_KEY: 'push-device-id' = 'push-device-id';
/** The server's shape: 16 to 64 base64url characters. 24 random bytes are 32 of them. */
export const DEVICE_ID_SHAPE: RegExp = /^[A-Za-z0-9_-]{16,64}$/;
const DEVICE_ID_BYTES: number = 24;

export interface DeviceIdStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
}

export function toBase64url(bytes: Uint8Array): string {
  let binary: string = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64url(text: string): Uint8Array {
  const binary: string = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c: string): number => c.charCodeAt(0));
}

/** The stored id, or a new one stored now. A stored value of the wrong shape is replaced. */
export async function pushDeviceId(store: DeviceIdStore, random: (bytes: Uint8Array) => Uint8Array): Promise<string> {
  const stored: unknown = await store.get(DEVICE_ID_KEY);
  if (typeof stored === 'string' && DEVICE_ID_SHAPE.test(stored)) return stored;
  const id: string = toBase64url(random(new Uint8Array(DEVICE_ID_BYTES)));
  await store.put(DEVICE_ID_KEY, id);
  return id;
}
