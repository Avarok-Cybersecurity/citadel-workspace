/** The device's own key sign-in over the page's socket (device-key-sign-in.ts). */
import { awaitConnectOutcome, type ConnectOutcome } from '@/lib/connection/await-connect-outcome';
import { websocketService } from '@/lib/websocket-service';
import type { DeviceAccount, DeviceKeyIO } from './device-key-sign-in';

/** A sign-in's own budget, as the password form gives it. */
const CONNECT_TIMEOUT_MS: number = 30_000;

export function browserDeviceKey(): DeviceKeyIO {
  return {
    connect: async (account: DeviceAccount): Promise<ConnectOutcome> => {
      const requestId: string = crypto.randomUUID();
      const outcome: Promise<ConnectOutcome> = awaitConnectOutcome(requestId, CONNECT_TIMEOUT_MS);
      try {
        await websocketService.connect(requestId, account.username, account.serverAddress, 'device-key', account.settings);
      } catch (error) {
        // Nothing answers a request that was never sent.
        const _unanswered: Promise<ConnectOutcome | undefined> = outcome.catch((): undefined => undefined);
        throw error;
      }
      return outcome;
    },
  };
}
