/**
 * The handover (mobile-onboarding/installed-agent-handover.ts) bound to this page: the leader's
 * client as the agent it asks, its socket closed and reopened as the steps say, and the request
 * queue held until the page is on the agent it ends with.
 *
 * Loaded by resolve-agent-transport.ts when the installed agent answers, never at start-up: it
 * reaches the service, whose start-up imports that module.
 */
import { toast } from 'sonner';
import { HandoverRefusedError, type InPageAgent } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { websocketService } from '../websocket-service';
import { instanceManager } from '../multi-instance';
import { debugLog } from '../debug-config';
import { leaderClientAgent } from './leader-client-agent';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { mobileSeam, type InPageAgentSource } from '../mobile-onboarding/lane-seams';
import { transportReadiness } from '../mobile-onboarding/transport-readiness';
import { installedAgentIsTheWriter, pinTransport } from '../mobile-onboarding/resolve-agent-transport';
import { watchForItAgain } from '../mobile-onboarding/page-installed-watch';
import { HandoverUnmirroredError, handOverThisPage, MOVED_FOR_GOOD } from '../mobile-onboarding/installed-agent-handover';
import type { InstalledAgentWriter } from '../mobile-onboarding/installed-agent-writer';
import { saysTheBrowserKeepsTheAccounts } from './handover-not-done';
import { keptThingsMove, type KeptThingsMove } from './kept-things-move';

/** Two sentences, read at leisure. */
const MOVED_SHOWN_MS: number = 15_000;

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
  const kept: KeptThingsMove = keptThingsMove();
  try {
    const writer: InstalledAgentWriter = await handOverThisPage({
      inPage,
      boundAgent: leaderClientAgent((): WorkspaceClient | null => websocketService.client),
      endInPage: async (): Promise<void> => { left = true; pinTransport('loopback'); await websocketService.initOps.closeLeaderClient(); },
      bindInstalled: async (): Promise<void> => { await websocketService.initOps.createWebSocketAsLeader(); },
      movedForGood: (): void => { toast.info(MOVED_FOR_GOOD, { duration: MOVED_SHOWN_MS }); },
      ...kept.steps,
    });
    installedAgentIsTheWriter(writer);
    kept.toWriter(writer);
    pinTransport(null);
  } catch (error: unknown) {
    if (error instanceof HandoverUnmirroredError) {
      // The installed agent holds the accounts and the lease: stay with it.
      pinTransport(null);
      // Kept after the toast: the agent's words name the kind of record.
      console.error('[handover]', error);
      toast.warning(error.message);
      return;
    }
    saysTheBrowserKeepsTheAccounts(error);
    if (left) await reopenOn('worker');
    // An agent that refused them would again: the in-page agent, for the rest of this page's life.
    if (error instanceof HandoverRefusedError) return pinTransport('worker');
    // One that stopped answering may come round, and then both would run the accounts.
    pinTransport(null);
    await watchForItAgain();
  } finally {
    release();
  }
}
