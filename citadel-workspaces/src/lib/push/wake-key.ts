/**
 * This device's wake key, as the page sees it: only its public half, asked of the service worker
 * (public/push-sw.js), which makes and keeps the key pair (public/wake-seal/device-wake-key.js).
 * Every push notice is sealed to it; a registration carries it, and the server refuses one
 * without it.
 */

/** public/push-sw.js answers this message type; the worker's test holds the two equal. */
export const WAKE_KEY_MESSAGE_TYPE: 'citadel-wake-key' = 'citadel-wake-key';
/** An encoded ML-KEM-768 public key (FIPS 203). */
export const WAKE_KEY_LENGTH: number = 1184;

/** The worker's answer, `{publicKey}` or `{error}`, as the key or the error it reports. */
export function wakeKeyFrom(answer: unknown): Uint8Array {
  if (answer === null || typeof answer !== 'object') throw new Error('the service worker answered the wake key request with nothing');
  const { publicKey, error } = answer as { publicKey?: unknown; error?: unknown };
  if (typeof error === 'string') throw new Error(`the service worker could not make this device's wake key: ${error}`);
  if (!ArrayBuffer.isView(publicKey) || publicKey.byteLength !== WAKE_KEY_LENGTH) {
    throw new Error('the service worker answered with something that is not a wake key');
  }
  return new Uint8Array(publicKey.buffer, publicKey.byteOffset, publicKey.byteLength);
}

/** Asks `worker` for the wake key over a fresh channel, waiting at most `timeoutMs`. */
export function askWorkerForWakeKey(worker: ServiceWorker, timeoutMs: number): Promise<Uint8Array> {
  const channel: MessageChannel = new MessageChannel();
  return new Promise<Uint8Array>((resolve, reject) => {
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
      channel.port1.close();
      reject(new Error('the service worker did not hand over the wake key'));
    }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent): void => {
      clearTimeout(timer);
      channel.port1.close();
      try {
        resolve(wakeKeyFrom(event.data));
      } catch (error: unknown) {
        reject(error);
      }
    };
    worker.postMessage({ type: WAKE_KEY_MESSAGE_TYPE }, [channel.port2]);
  });
}
