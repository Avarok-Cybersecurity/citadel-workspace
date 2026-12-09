/**
 * The wake key a new device offers when it is paired (`DeviceJoinBegin.wake_key_b64`). The
 * approving device certifies it with the device, and turning push on later registers the same
 * key (subscribe.ts): both read it from the service worker through `PushDeviceIO.wakeKey`.
 *
 * None only where no push can ever reach this browser, so nothing would ever be woken. Anywhere
 * else a worker that cannot hand its key over stops the pairing: a device paired without its key
 * could never turn push on, as only the primary certifies a wake key afterwards.
 */
import type { PushSupport } from './support';
import type { PushDeviceIO } from './subscribe';

export type PairingWakeKeyIO = Pick<PushDeviceIO, 'support' | 'wakeKey'>;

/** Whether a browser with this support could ever take a push, now or after a step the person can take. */
export function canEverTakePush(support: PushSupport): boolean {
  switch (support.kind) {
    case 'supported':
    case 'denied':
    case 'ios-needs-home-screen':
      return true;
    case 'unsupported':
    case 'ios-too-old':
      return false;
  }
}

export async function pairingWakeKey(io: PairingWakeKeyIO): Promise<Uint8Array | null> {
  return canEverTakePush(io.support()) ? io.wakeKey() : null;
}
