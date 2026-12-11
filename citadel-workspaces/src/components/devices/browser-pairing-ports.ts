/** The device screens' ports in the app: the agent over the page's socket, the drop box on this site. */
import { browserAgentPort } from '@/lib/recovery/recovery-ports';
import { httpDropBox } from '@/lib/device-pairing/drop-box';
import { approvingAgent, joiningAgent, pairingRefusalKind } from '@/lib/device-pairing/pairing-agent';
import { accountDevices } from '@/lib/device-pairing/account-devices';
import { pickQrDecoder } from '@/lib/device-pairing/camera/qr-decoder';
import type { Ask } from '@/lib/device-pairing/agent-ask';
import { browserPushIO } from '@/lib/push/push-browser';
import { pairingWakeKey } from '@/lib/push/pairing-wake-key';
import type { PairingPorts } from './pairing-ports';

/** A pairing step is the agent's own work plus, for a grant, a sign-in: a server round trip or two. */
const AGENT_STEP_MS: number = 60_000;
/** How often an empty drop box slot is looked at again; well inside its rate limit. */
const POLL_MS: number = 2_000;
/** The drop box keeps a pairing ten minutes from its first write. */
const DEADLINE_MS: number = 10 * 60_000;
/** A phone between two networks, or a page coming back from sleep, is back well within this. */
const OFFLINE_MS: number = 30_000;
const SCAN_INTERVAL_MS: number = 250;
const seenDigests: Set<string> = new Set();

export function browserPairingPorts(): PairingPorts {
  const ask: Ask = { port: browserAgentPort(), timeoutMs: AGENT_STEP_MS, kindOf: pairingRefusalKind };
  const media: MediaDevices | undefined = navigator.mediaDevices;
  return {
    origin: location.origin,
    dropBox: httpDropBox(location.origin, (input: string, init: RequestInit): Promise<Response> => fetch(input, init)),
    approvingAgent: (cid: bigint) => approvingAgent(ask, cid),
    joiningAgent: (settings) => joiningAgent(ask, settings, (): Promise<Uint8Array | null> => pairingWakeKey(browserPushIO)),
    accountDevices: (cid: bigint) => accountDevices(ask, cid),
    decoder: () => pickQrDecoder(false),
    getUserMedia: media?.getUserMedia ? (c: MediaStreamConstraints): Promise<MediaStream> => media.getUserMedia(c) : null,
    scanIntervalMs: SCAN_INTERVAL_MS,
    timing: {
      pollMs: POLL_MS, deadlineMs: DEADLINE_MS, offlineMs: OFFLINE_MS, now: (): number => Date.now(),
      wait: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); }),
    },
    seenDigests,
  };
}
