/**
 * Handing the service worker what it trusts a push's signed notice from (public/wake-seal/
 * wake-anchors.js): for this device as an account registered it, the wake key of the server it
 * registered with (`PushKey.wake_verifying_key`). Without one, every notice that server signs is
 * shown as the generic notification and reaches the page as no notice at all.
 */
import { fromBase64url } from './device-id';

/** public/wake-seal/wake-anchors.js answers these; the worker's test holds the two equal. */
export const WAKE_ANCHOR_MESSAGE_TYPE: 'citadel-wake-anchor' = 'citadel-wake-anchor';
export const WAKE_ANCHOR_FORGET_MESSAGE_TYPE: 'citadel-wake-anchor-forget' = 'citadel-wake-anchor-forget';
/** An encoded ML-DSA-44 verifying key (FIPS 204). */
export const WAKE_VERIFYING_KEY_LENGTH: number = 1312;

/** The server's wake key from its base64url, or an error naming what is wrong with it. */
export function wakeVerifyingKey(text: string): Uint8Array {
  const key: Uint8Array = fromBase64url(text);
  if (key.byteLength !== WAKE_VERIFYING_KEY_LENGTH) throw new Error('the server named a wake key that is not one');
  return key;
}

/** The worker's answer, `{ok}` or `{error}`. */
export function anchoredFrom(answer: unknown): void {
  if (answer !== null && typeof answer === 'object' && (answer as { ok?: unknown }).ok === true) return;
  const error: unknown = answer !== null && typeof answer === 'object' ? (answer as { error?: unknown }).error : undefined;
  throw new Error(`the service worker did not keep the server's wake key: ${typeof error === 'string' ? error : 'no answer'}`);
}

/** Posts `message` to `worker` over a fresh channel and waits at most `timeoutMs` for its answer. */
export function tellWorker(worker: ServiceWorker, message: Record<string, unknown>, timeoutMs: number): Promise<void> {
  const channel: MessageChannel = new MessageChannel();
  return new Promise<void>((resolve, reject) => {
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => {
      channel.port1.close();
      reject(new Error('the service worker did not answer about the server\'s wake key'));
    }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent): void => {
      clearTimeout(timer);
      channel.port1.close();
      try {
        anchoredFrom(event.data);
        resolve();
      } catch (error: unknown) {
        reject(error);
      }
    };
    worker.postMessage(message, [channel.port2]);
  });
}
