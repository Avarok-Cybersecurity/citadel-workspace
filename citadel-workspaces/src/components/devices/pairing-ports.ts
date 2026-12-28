/**
 * Everything the device screens reach outside themselves, handed in as one value: the agent,
 * the drop box, the camera and decoder, and the clock. The app passes the browser's
 * (browser-pairing-ports.ts); the harness passes stand-ins behind the same shapes.
 */
import type { DropBox } from '@/lib/device-pairing/drop-box';
import type { ApprovingAgent, JoiningAgent } from '@/lib/device-pairing/pairing-agent';
import type { AccountDevices } from '@/lib/device-pairing/account-devices';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import type { QrDecoder } from '@/lib/device-pairing/camera/qr-decoder';
import type { GetUserMedia } from '@/lib/device-pairing/camera/camera-scan';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import type { SessionSecuritySettings } from '@/lib/security-utils';

export interface PairingPorts {
  /** The origin the page is served from: its drop box, and the origin a new device's code names. */
  origin: string;
  dropBox: DropBox;
  approvingAgent: (cid: bigint) => ApprovingAgent;
  joiningAgent: (securitySettings: SessionSecuritySettings) => JoiningAgent;
  /** What an approval shows the agent when it wants a sign-in on this page first. */
  signInHere: SignInHere;
  accountDevices: (cid: bigint) => AccountDevices;
  decoder: () => Promise<QrDecoder>;
  getUserMedia: GetUserMedia | null;
  scanIntervalMs: number;
  timing: PairingTiming;
  /** Codes already scanned on this page: one set for the page's life. */
  seenDigests: Set<string>;
}
