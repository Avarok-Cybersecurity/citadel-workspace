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
import { notRestored, type KeptSessionsBack } from '../mobile-onboarding/kept-sessions-back';
import type { LeaseRecovered } from '../mobile-onboarding/lease-recovery';
import { traceConnection, traceConnectionChange } from '../bug-report/connection-trace';
import { mirrorFailureToken, keptSessionsBackToken } from './mirror-trace';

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
  onMirror: (result: MirrorResult): void => {
    mirrorStatus.report(result);
    if ('lease' in result) return traceConnectionChange('mirror', 'ok');
    // At error, so it is in every report: a mirror that keeps failing is what lets this browser's copy go stale.
    console.error('The Citadel Agent’s changes could not be copied to this browser:', result.error);
    traceConnectionChange('mirror', mirrorFailureToken(result.error));
  },
  onKeptSessionsBack: (back: KeptSessionsBack): void => {
    traceConnection('sessions-back', keptSessionsBackToken(back));
    if (back.kind === 'failed') console.error('The browser’s copy of the signed-in accounts could not be given back to the Citadel Agent:', back.error);
    const lost: readonly bigint[] = notRestored(back);
    if (lost.length > 0) console.warn(`The Citadel Agent did not sign ${lost.length} account(s) back in from this browser’s copy.`);
  },
  onLeaseRecovered: (outcome: LeaseRecovered | { readonly kind: 'failed'; readonly error: unknown }): void => {
    if (outcome.kind === 'failed') {
      console.error('This browser’s copy knows a newer lease than the Citadel Agent holds, and the agent could not be made to take one above it:', outcome.error);
      return traceConnection('mirror', `lease-recovery-failed:${mirrorFailureToken(outcome.error)}`);
    }
    console.warn(`This browser’s copy knew a newer lease than the Citadel Agent held, so every copy was refused; the agent has taken a newer one (${outcome.kind}).`);
    traceConnection('mirror', `lease-recovered:${outcome.kind}`);
  },
  mirroringStopped: (): void => mirrorStatus.stopped(),
  watchBinding,
  notSignedIn: (cids: readonly bigint[]): void => console.warn(`The Citadel Agent had not signed ${cids.length} moved session(s) in within ${HANDOVER_SIGN_IN_MS} ms.`),
};
