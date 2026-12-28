/** The device screens' ports in the app: the agent over the page's socket, the drop box on this page's own site. */
import { browserAgentPort } from '@/lib/recovery/recovery-ports';
import { browserPushIO } from '@/lib/push/push-browser';
import { pairingWakeKey } from '@/lib/push/pairing-wake-key';
import { browserSignInHere } from '@/lib/sessions/sign-in-here';
import { pairingPortsOver } from './pairing-ports-over';
import type { PairingPorts } from './pairing-ports';

export function browserPairingPorts(): PairingPorts {
  return pairingPortsOver(browserAgentPort(), (): Promise<Uint8Array | null> => pairingWakeKey(browserPushIO), location.origin, null, browserSignInHere);
}
