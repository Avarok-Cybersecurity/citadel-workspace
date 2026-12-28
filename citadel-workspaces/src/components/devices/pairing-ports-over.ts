/**
 * The device screens' ports over a given agent and drop box site: the drop box and the origin a
 * new device's code names, the camera and decoder, and the pace of every wait. The app hands in its socket (browser-pairing-ports.ts); the consent
 * pop-up hands in its own in-memory agent (oauth-popup/consent-pairing.ts). This module imports
 * no socket, so the pop-up's bundle stays free of the app's.
 */
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { httpDropBox } from '@/lib/device-pairing/drop-box';
import { approvingAgent, joiningAgent, pairingRefusalKind, type WakeKeyPort } from '@/lib/device-pairing/pairing-agent';
import { accountDevices } from '@/lib/device-pairing/account-devices';
import { pickQrDecoder } from '@/lib/device-pairing/camera/qr-decoder';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import type { Ask } from '@/lib/device-pairing/agent-ask';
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

/**
 * `wakeKey`: the push key a new device offers so the other can wake it (null when it has none).
 * `origin`: the site whose drop box the pairing uses, which a new device's code names.
 * `signInWindow`: the app a joining sign-in window signs in for; null where a device joins.
 * `signInHere`: how an approver shows the agent the person has the account.
 */
export function pairingPortsOver(port: AgentPort, wakeKey: WakeKeyPort, origin: string, signInWindow: string | null, signInHere: SignInHere): PairingPorts {
  const ask: Ask = { port, timeoutMs: AGENT_STEP_MS, kindOf: pairingRefusalKind };
  const media: MediaDevices | undefined = navigator.mediaDevices;
  return {
    origin,
    dropBox: httpDropBox(origin, (input: string, init: RequestInit): Promise<Response> => fetch(input, init)),
    approvingAgent: (cid: bigint) => approvingAgent(ask, cid),
    joiningAgent: (settings) => joiningAgent(ask, settings, wakeKey, signInWindow),
    signInHere,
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
