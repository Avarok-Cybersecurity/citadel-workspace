/**
 * This page's half of keeping the browser's copy of the accounts while the installed agent is the
 * writer (mobile-onboarding/installed-agent-writer.ts): its timer, its clock, its transport
 * readiness and its mirror status. The same for a page that handed over and one that came back.
 */
import { toast } from 'sonner';
import type { InternalServiceResponse, Mirrored, MirrorResult, MirrorTimer } from 'citadel-internal-service-wasm-client';
import type { ResponseType } from 'citadel-workspace-client-ts';
import type { StoredSession } from '@/types/session-types';
import type { SignInSteps } from '../mobile-onboarding/installed-agent-handover';
import type { MirrorSteps, OwnCopiesGiven } from '../mobile-onboarding/installed-agent-writer';
import { IN_PAGE_AGENT, MIRROR_INSTALLED_AGENT_EVERY_MS } from '../mobile-onboarding/in-page-agent';
import { accountsGivenForGood, accountsNoLongerGiven } from '../mobile-onboarding/given-copy';
import { mirrorStatus } from '../mobile-onboarding/mirror-status';
import { PAGE_CLOCK } from '../mobile-onboarding/resolve-agent-transport';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';
import { notRestored, type KeptSessionsBack } from '../mobile-onboarding/kept-sessions-back';
import type { LeaseRecovered } from '../mobile-onboarding/lease-recovery';
import { traceConnection, traceConnectionChange } from '../bug-report/connection-trace';
import { installedPageValues, PAGE_PROOFS } from './installed-page-values';
import { keptSessionsBackToken, mirroredToken, mirrorFailureToken } from './mirror-trace';
import { LEADER_WIRE_EVENT } from './leader-inbound-handler';
import { eventEmitter } from '../event-emitter';
import { connectionManager } from '../connection';
import { leftOutSayer } from '../mobile-onboarding/accounts-left-out';
import { unsentApart, unsentHere } from '../mobile-onboarding/unsent-apart';

/** The installed agent signs each moved session in with its resume credential: a server round trip each. */
const HANDOVER_SIGN_IN_MS: number = 20_000;

/** Two sentences, read at leisure. */
const LEFT_OUT_SHOWN_MS: number = 15_000;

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

/** The leading tab hears the agent's answers to every tab. */
const SIGNED_IN: readonly string[] = ['ConnectSuccess', 'RegisterSuccess', 'SessionAttached'] satisfies readonly ResponseType[];
export function watchSignIns(signedIn: () => void): () => void {
  return eventEmitter.on<InternalServiceResponse>(LEADER_WIRE_EVENT, (message: InternalServiceResponse): void => {
    if (typeof message === 'object' && SIGNED_IN.some((kind: string): boolean => kind in message)) signedIn();
  });
}

/** On this browser's list, since it had a copy. */
const accountName = (cid: bigint): string | null =>
  connectionManager.getStoredSessionsArray().find((s: StoredSession): boolean => s.cid === cid)?.username ?? null;

/** Once a page for each account. */
const saysLeftOut: (mirrored: Mirrored) => void = leftOutSayer(
  accountName,
  (text: string): void => { toast.warning(text, { duration: LEFT_OUT_SHOWN_MS }); },
);

export const PAGE_MIRROR_STEPS: MirrorSteps & SignInSteps = {
  leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
  mirrorEveryMs: MIRROR_INSTALLED_AGENT_EVERY_MS,
  signInWithinMs: HANDOVER_SIGN_IN_MS,
  clock: PAGE_CLOCK,
  timer: PAGE_TIMER,
  installedPageValues,
  proofs: PAGE_PROOFS,
  onMirror: (result: MirrorResult): void => {
    mirrorStatus.report(result);
    if ('lease' in result) {
      accountsNoLongerGiven();
      traceConnectionChange('mirror', mirroredToken(result));
      unsentApart.set(unsentHere(result.unsentApart, accountName));
      return saysLeftOut(result);
    }
    // At error, so it is in every report: a mirror that keeps failing is what lets this browser's copy go stale.
    console.error('The Citadel Agent’s changes could not be copied to this browser:', result.error);
    traceConnectionChange('mirror', mirrorFailureToken(result.error));
  },
  onNothingLent: (currentUntilMs: number, failed: unknown): void => {
    accountsGivenForGood(currentUntilMs);
    if (failed !== null) console.error('[handover] this browser could not note since when its copy is old:', failed);
    traceConnectionChange('mirror', 'nothing-lent');
  },
  onKeptSessionsBack: (back: KeptSessionsBack): void => {
    traceConnection('sessions-back', keptSessionsBackToken(back));
    if (back.kind === 'failed') console.error('The browser’s copy of the signed-in accounts could not be given back to the Citadel Agent:', back.error);
    const lost: readonly bigint[] = notRestored(back);
    if (lost.length > 0) console.warn(`The Citadel Agent did not sign ${lost.length} account(s) back in from this browser’s copy.`);
  },
  onLeaseRecovered: (outcome: LeaseRecovered | { readonly kind: 'failed'; readonly error: unknown }): void => {
    if (outcome.kind === 'failed') {
      console.error('[handover] lease recovery failed:', outcome.error);
      return traceConnection('mirror', `lease-recovery-failed:${mirrorFailureToken(outcome.error)}`);
    }
    console.warn(`[handover] lease recovered: ${outcome.kind}`);
    traceConnection('mirror', `lease-recovered:${outcome.kind}`);
  },
  onOwnCopiesGiven: (outcome: OwnCopiesGiven): void => {
    if (outcome.kind === 'failed') console.error('[handover] the browser’s own copies could not be given:', outcome.error);
    traceConnection('mirror', outcome.kind === 'given' ? `own-copies-given:${outcome.written}` : `own-copies-failed:${mirrorFailureToken(outcome.error)}`);
  },
  mirroringStopped: (): void => {
    mirrorStatus.stopped();
    // The browser's own agent may send them: what the last copy said is not known to be so.
    unsentApart.set([]);
  },
  watchBinding,
  watchSignIns,
  notSignedIn: (cids: readonly bigint[]): void => console.warn(`The Citadel Agent had not signed ${cids.length} moved session(s) in within ${HANDOVER_SIGN_IN_MS} ms.`),
};
