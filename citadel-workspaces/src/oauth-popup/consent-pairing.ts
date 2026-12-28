/**
 * "Sign in with another device" in the consent pop-up: the main sign-in's own pairing (JoinFlow,
 * SignInWithDevice) on the pop-up's in-memory agent. Two things differ, both because this window
 * keeps nothing:
 *
 * - It never takes the identity. A handover's proof is what lets the old primary delete its root;
 *   this window forgets the root when it closes, so the proof is withheld and the root stays where
 *   it was (approve-flow.ts: a handover with no proof leaves the root on that device).
 * - Its sign-in is not the pairing's. The pairing signs in before the consent attempt exists, and
 *   a consent counts only on a connection newer than its attempt, so the pop-up signs in again
 *   with the enrolled key (consent-sign-in.ts). Whatever the pairing's own sign-in said, the
 *   enrolment stands; that later sign-in is the one whose answer the person sees.
 *
 * Its drop box is the UI's (lib/device-pairing/pairing-origin.ts), not this page's: the device
 * that approves has the app open there, and reads only codes that name its own origin.
 */
import type { Enrolled, JoiningAgent } from '@/lib/device-pairing/pairing-agent';
import type { AgentPort } from '@/lib/recovery/recovery-ports';
import { pairingPortsOver } from '@/components/devices/pairing-ports-over';
import type { PairingPorts } from '@/components/devices/pairing-ports';
import type { SignInHere } from '@/lib/sessions/sign-in-here';
import { originOfTarget, type PopupLink } from './popup-link';

/** What the sign-in screen needs for "Sign in with another device"; null where the page has no drop box to use. */
export interface ConsentPairing {
  readonly ports: PairingPorts;
  /** The name the approving device and the account's device list show for this window. */
  readonly deviceLabel: string;
}

/** As SignInWithDevice's field takes it, and as long as the SDK lets a sign-in window's app be (MAX_SIGN_IN_APP_LEN). */
const LABEL_MAX: number = 64;

/** A window that lives for one consent offers no push key: there is nothing to wake later. */
const NO_WAKE_KEY = async (): Promise<null> => null;
/** This window only joins: it approves no device, so nothing here is ever asked to show the account. */
const NO_SIGN_IN_HERE: SignInHere = {
  quietly: async (): Promise<boolean> => false,
  withProof: async (): Promise<never> => { throw new Error('this window approves no device'); },
};

/** `enrolled`: told the account a grant signed this window in as, so closing the window withdraws it. */
export function forThisWindowOnly(agent: JoiningAgent, enrolled: (joinedCid: bigint) => void): JoiningAgent {
  return {
    ...agent,
    grant: async (pairingId: string, grant: Uint8Array): Promise<Enrolled> => {
      const done: Enrolled = await agent.grant(pairingId, grant);
      enrolled(done.joined.cid);
      const signedIn: Promise<void> = done.signedIn.catch((): void => undefined);
      return {
        joined: { ...done.joined, handoverProof: null },
        signedIn,
      };
    },
  };
}

/**
 * The app this window signs in for, as the link names its return: the host the kernel later checks
 * against the app's registered return origin (consent-flow.ts). Its code commits to it and the
 * approving device shows it. Null for a host the SDK would refuse as too long: cut short, it could
 * read as another site.
 */
export function consentAppHost(link: PopupLink): string | null {
  const host: string = new URL(originOfTarget(link.target)).host;
  return host.length > LABEL_MAX ? null : host;
}

/** "Sign-in for notes.example": the app that opened this window, as the link names its return. */
export function consentDeviceLabel(link: PopupLink): string {
  return `Sign-in for ${new URL(originOfTarget(link.target)).host}`.slice(0, LABEL_MAX);
}

export function consentPairing(port: AgentPort, pairingOrigin: string | null, link: PopupLink, enrolled: (joinedCid: bigint) => void): ConsentPairing | null {
  const app: string | null = consentAppHost(link);
  if (pairingOrigin === null || app === null) return null;
  const ports: PairingPorts = pairingPortsOver(port, NO_WAKE_KEY, pairingOrigin, app, NO_SIGN_IN_HERE);
  return {
    ports: { ...ports, joiningAgent: (settings) => forThisWindowOnly(ports.joiningAgent(settings), enrolled) },
    deviceLabel: consentDeviceLabel(link),
  };
}
