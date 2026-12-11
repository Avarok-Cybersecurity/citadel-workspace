/**
 * The handover (mobile-onboarding/installed-agent-handover.ts) bound to this page: the leader's
 * client as the agent it asks, its socket closed and reopened as the steps say, and the request
 * queue held until the page is on the agent it ends with.
 *
 * Loaded by resolve-agent-transport.ts when the installed agent answers, never at start-up: it
 * reaches the service, whose start-up imports that module.
 */
import { toast } from 'sonner';
import { HandoverRefusedError, writerLease, type InPageAgent, type MirrorResult, type MirrorTimer, type StandbyAgent, type WriterLease } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { websocketService } from '../websocket-service';
import { instanceManager } from '../multi-instance';
import { debugLog } from '../debug-config';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { recovery } from '../recovery-route/recovery';
import { leaderClientAgent } from './leader-client-agent';
import { keptFilesMover, reportMoved } from './kept-files-move';
import { filesOnTheMove } from '../received-files/files-on-the-move';
import { agentFacts } from '../agent-update/agent-facts';
import { setBrowserAgentRole } from '../mobile-onboarding/browser-agent-role';
import { agentMode } from '../mobile-onboarding/agent-mode';
import { mobileSeam, type InPageAgentSource } from '../mobile-onboarding/lane-seams';
import { IN_PAGE_AGENT, MIRROR_INSTALLED_AGENT_EVERY_MS } from '../mobile-onboarding/in-page-agent';
import { transportReadiness, type TransportReadiness } from '../mobile-onboarding/transport-readiness';
import { mirrorStatus } from '../mobile-onboarding/mirror-status';
import { PAGE_CLOCK, installedAgentIsTheWriter, pinTransport } from '../mobile-onboarding/resolve-agent-transport';
import {
  HandoverUnmirroredError, followInstalledAgent, handOverThisPage, handoverFailureText, type FollowSteps, type InstalledAgentWriter,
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

/** A file's last step reads the whole of it back before answering. */
const FILE_STEP_MS: number = 600_000;

const client = (): WorkspaceClient | null => websocketService.client;

/** What following takes here; each time the page is on the installed agent, `met` runs too. */
function followSteps(met: () => void): FollowSteps {
  return {
    boundAgent: leaderClientAgent(client),
    leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
    mirrorEveryMs: MIRROR_INSTALLED_AGENT_EVERY_MS,
    timer: PAGE_TIMER,
    onMirror: (result: MirrorResult): void => mirrorStatus.report(result),
    mirroringStopped: (): void => mirrorStatus.stopped(),
    watchBinding: (bound: () => void, left: () => void): (() => void) => watchBinding((): void => { bound(); met(); }, left),
  };
}

/** The installed agent is this page's writer: `follow` starts the mirrors, and the files move now and at each re-bind. */
async function withItsFiles(follow: (steps: FollowSteps) => Promise<InstalledAgentWriter>): Promise<void> {
  let moveFiles: () => Promise<void> = async (): Promise<void> => undefined;
  const writer: InstalledAgentWriter = await follow(followSteps((): void => { void moveFiles(); }));
  installedAgentIsTheWriter(writer);
  setBrowserAgentRole('standby');
  moveFiles = keptFilesMover({
    taken: (): boolean => agentFacts.get().takesKeptFiles === true,
    installed: leaderClientAgent(client, FILE_STEP_MS),
    standby: writer.standby,
    leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
    following: writer.mirroring,
    moving: filesOnTheMove.set,
    report: reportMoved,
  });
  void moveFiles();
}

/**
 * A page that opened with the installed agent already running this browser's accounts follows it
 * as the page that handed over did, so a fallback starts from what it last wrote.
 */
export async function followTheInstalledAgent(): Promise<void> {
  const source: InPageAgentSource | null = mobileSeam('inPageAgent');
  const onInstalled = (): boolean => instanceManager.isLeader && agentMode.get() === 'loopback';
  if (source === null || !onInstalled()) return;
  const inPage: InPageAgent = await source();
  const standby: StandbyAgent = await inPage.startStandby();
  if (!onInstalled()) {
    standby.close('the page left the installed agent');
    return;
  }
  const known: WriterLease | null = await writerLease(standby);
  await withItsFiles(async (steps: FollowSteps): Promise<InstalledAgentWriter> => followInstalledAgent(steps, standby, known));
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
    await withItsFiles((steps: FollowSteps): Promise<InstalledAgentWriter> => handOverThisPage({
      ...steps,
      inPage,
      endInPage: async (): Promise<void> => { left = true; pinTransport('loopback'); await websocketService.initOps.closeLeaderClient(); },
      bindInstalled: async (): Promise<void> => { await websocketService.initOps.createWebSocketAsLeader(); },
      signInWithinMs: HANDOVER_SIGN_IN_MS,
      clock: PAGE_CLOCK,
      notSignedIn: (cids: readonly bigint[]): void => console.warn(`The Citadel Agent had not signed ${cids.length} moved session(s) in within ${HANDOVER_SIGN_IN_MS} ms.`),
    }));
    pinTransport(null);
  } catch (error: unknown) {
    if (error instanceof HandoverUnmirroredError) {
      // The installed agent holds the accounts and the lease: stay with it; the next page follows it.
      setBrowserAgentRole('standby');
      pinTransport(null);
      toast.warning(error.message);
      return;
    }
    // A refusal would come again: the next page opens on the installed agent rather than retry it.
    if (error instanceof HandoverRefusedError) setBrowserAgentRole('none');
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
