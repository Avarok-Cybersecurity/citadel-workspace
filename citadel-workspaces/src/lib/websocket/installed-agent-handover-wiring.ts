/**
 * The handover (mobile-onboarding/installed-agent-handover.ts) bound to this page: the leader's
 * client as the agent it asks, its socket closed and reopened as the steps say, and the request
 * queue held until the page is on the agent it ends with.
 *
 * Loaded by resolve-agent-transport.ts when the installed agent answers, never at start-up: it
 * reaches the service, whose start-up imports that module.
 */
import { toast } from 'sonner';
import type { InPageAgent, MirrorResult, MirrorTimer } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { websocketService } from '../websocket-service';
import { instanceManager } from '../multi-instance';
import { debugLog } from '../debug-config';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '../recovery-route/recovery';
import { leaderClientAgent } from './leader-client-agent';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { mobileSeam, type InPageAgentSource } from '../mobile-onboarding/lane-seams';
import { IN_PAGE_AGENT, MIRROR_INSTALLED_AGENT_EVERY_MS } from '../mobile-onboarding/in-page-agent';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';
import { mirrorStatus } from '../mobile-onboarding/mirror-status';
import { PAGE_CLOCK, installedAgentIsTheWriter, pinTransport } from '../mobile-onboarding/resolve-agent-transport';
import {
  HandoverUnmirroredError, handOverThisPage, handoverFailureText, type InstalledAgentWriter,
} from '../mobile-onboarding/installed-agent-handover';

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

async function reopenOn(mode: 'loopback' | 'worker' | null): Promise<void> {
  pinTransport(mode);
  await websocketService.initOps.closeLeaderClient();
  // A failure here is the readiness failure every waiting control shows; nothing more to say.
  await websocketService.initOps.createWebSocketAsLeader().catch((e: unknown): void => debugLog('Handover', 'reopening failed', e));
}

export async function handOverToTheInstalledAgent(): Promise<void> {
  const source: InPageAgentSource | null = mobileSeam('inPageAgent');
  if (!instanceManager.isLeader || agentMode.get() !== 'worker' || source === null) return;
  const inPage: InPageAgent = await source();
  if (!inPage.durable) {
    // Nothing to mirror into: the agent's records could not come back if it stopped.
    console.warn('An installed Citadel agent now answers, and this browser keeps no store to hand over from; staying on the in-page agent.');
    return;
  }
  const release: () => void = transportReadiness.hold();
  let left: boolean = false;
  try {
    const writer: InstalledAgentWriter = await handOverThisPage({
      inPage,
      boundAgent: leaderClientAgent((): WorkspaceClient | null => websocketService.client),
      endInPage: async (): Promise<void> => { left = true; pinTransport('loopback'); await websocketService.initOps.closeLeaderClient(); },
      bindInstalled: async (): Promise<void> => { await websocketService.initOps.createWebSocketAsLeader(); },
      leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
      mirrorEveryMs: MIRROR_INSTALLED_AGENT_EVERY_MS,
      signInWithinMs: HANDOVER_SIGN_IN_MS,
      clock: PAGE_CLOCK,
      timer: PAGE_TIMER,
      onMirror: (result: MirrorResult): void => mirrorStatus.report(result),
      mirroringStopped: (): void => mirrorStatus.stopped(),
      watchBinding,
      notSignedIn: (cids: readonly bigint[]): void => console.warn(`The Citadel Agent had not signed ${cids.length} moved session(s) in within ${HANDOVER_SIGN_IN_MS} ms.`),
    });
    installedAgentIsTheWriter(writer);
    pinTransport(null);
  } catch (error: unknown) {
    if (error instanceof HandoverUnmirroredError) {
      // The installed agent holds the accounts and the lease: stay with it.
      pinTransport(null);
      toast.warning(error.message);
      return;
    }
    console.error('Handing over to the installed agent failed; this browser keeps the account.', error);
    // Acknowledging is the toast closing itself: the page has nothing more to undo.
    recoveryToast(recovery('session.handover-not-done', { dismiss: (): void => undefined }), { title: 'The Citadel Agent did not take over', description: handoverFailureText(error) });
    // Back to the in-page agent, for the rest of this page's life: no second attempt to race.
    if (left) await reopenOn('worker');
    else pinTransport('worker');
  } finally {
    release();
  }
}
