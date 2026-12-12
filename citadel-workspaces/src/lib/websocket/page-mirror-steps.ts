/**
 * This page's half of keeping the browser's copy of the accounts while the installed agent is the
 * writer (mobile-onboarding/installed-agent-writer.ts): its timer, its clock, its transport
 * readiness and its mirror status. The same for a page that handed over and one that came back.
 */
import type { MirrorResult, MirrorTimer } from 'citadel-internal-service-wasm-client';
import type { SignInSteps } from '../mobile-onboarding/installed-agent-handover';
import type { MirrorSteps } from '../mobile-onboarding/installed-agent-writer';
import { IN_PAGE_AGENT, MIRROR_INSTALLED_AGENT_EVERY_MS } from '../mobile-onboarding/in-page-agent';
import { mirrorStatus } from '../mobile-onboarding/mirror-status';
import { PAGE_CLOCK } from '../mobile-onboarding/resolve-agent-transport';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';

/** The installed agent signs each moved session in with its resume credential: a server round trip each. */
const HANDOVER_SIGN_IN_MS: number = 20_000;

const PAGE_TIMER: MirrorTimer = {
  set: (run: () => void, ms: number): unknown => window.setTimeout(run, ms),
  clear: (handle: unknown): void => window.clearTimeout(handle as number),
};

/** The page's client on the installed agent (loopback) again, or leaving it: transport readiness says. */
function watchBinding(bound: () => void, left: () => void): () => void {
  return transportReadiness.subscribe((): void => {
    const now: TransportReadiness = transportReadiness.get();
    if (now.kind === 'ready' && now.mode === 'loopback') bound();
    else left();
  });
}

export const PAGE_MIRROR_STEPS: MirrorSteps & SignInSteps = {
  leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
  mirrorEveryMs: MIRROR_INSTALLED_AGENT_EVERY_MS,
  signInWithinMs: HANDOVER_SIGN_IN_MS,
  clock: PAGE_CLOCK,
  timer: PAGE_TIMER,
  onMirror: (result: MirrorResult): void => mirrorStatus.report(result),
  mirroringStopped: (): void => mirrorStatus.stopped(),
  watchBinding,
  notSignedIn: (cids: readonly bigint[]): void => console.warn(`The Citadel Agent had not signed ${cids.length} moved session(s) in within ${HANDOVER_SIGN_IN_MS} ms.`),
};
