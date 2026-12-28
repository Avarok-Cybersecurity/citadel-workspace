/**
 * "Sign in with another device" on the harness: the shipped SignInWithDevice, JoinFlow and the
 * pop-up's own wrapper (forThisWindowOnly), with the deterministic stand-in agents and a drop box
 * that keeps the real one's rules (src/test-utils/device-pairing-fakes.ts). The other device is
 * an ApproveFlow in this page, driven by check-oauth-consent.mjs through `window.__otherDevice`.
 */
import { ApproveFlow } from '@/lib/device-pairing/approve-flow';
import type { PairingTiming } from '@/lib/device-pairing/flow-common';
import { forThisWindowOnly, type ConsentPairing } from '@/oauth-popup/consent-pairing';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';

/** Quick polls: the check waits on each screen, not on the drop box's real pace. */
const TIMING: PairingTiming = {
  pollMs: 100, deadlineMs: 600_000, offlineMs: 5_000, now: (): number => Date.now(),
  wait: (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); }),
};

/** The UI's site, as the deployment's citadel-pairing-origin names it: the code says this origin. */
const PAIRING_ORIGIN: string = 'https://work.avarok.net';

export interface OtherDevice {
  scan: (qrText: string) => Promise<boolean>;
  answer: (codesMatch: boolean) => Promise<void>;
}

export function harnessPairing(): ConsentPairing {
  const box: MemoryDropBox = memoryDropBox();
  const approve: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n),
    agent: fakeApprovingAgent('laptop', 'Phone'), dropBox: box, ownOrigin: PAIRING_ORIGIN, handover: false, seenDigests: new Set<string>(), timing: TIMING,
  }, (): void => undefined);
  const other: OtherDevice = { scan: (qr: string) => approve.scan(qr), answer: (m: boolean) => approve.answer(m) };
  (window as Window & { __otherDevice?: OtherDevice }).__otherDevice = other;
  return { deviceLabel: 'Sign-in for notes.example', ports: {
    origin: PAIRING_ORIGIN,
    dropBox: box,
    signInHere: noSignInHere, approvingAgent: () => { throw new Error('the pop-up approves no device'); },
    joiningAgent: () => forThisWindowOnly(fakeJoiningAgent('consent-window', { cid: 42n, username: 'ana.ruiz', serverAddress: 'stealth.work.avarok.net', primary: false }), (): void => undefined),
    accountDevices: () => { throw new Error('the pop-up lists no devices'); },
    decoder: () => Promise.reject(new Error('the new device scans nothing')),
    getUserMedia: null,
    scanIntervalMs: 200,
    timing: TIMING,
    seenDigests: new Set<string>(),
  } };
}
