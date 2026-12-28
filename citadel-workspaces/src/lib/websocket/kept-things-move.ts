/**
 * What this browser kept for itself, moved to the installed agent once that is this page's writer,
 * and tried again each time the page is back on it (citadel-internal-service docs/AGENT-HANDOVER.md).
 */
import { showingAccounts } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { keptHistory } from '../agent-conversations/kept-history';
import { agentFacts } from '../agent-update/agent-facts';
import { IN_PAGE_AGENT } from '../mobile-onboarding/in-page-agent';
import type { SignInSteps } from '../mobile-onboarding/installed-agent-handover';
import type { InstalledAgentWriter, MirrorSteps } from '../mobile-onboarding/installed-agent-writer';
import { filesOnTheMove } from '../received-files/files-on-the-move';
import { websocketService } from '../websocket-service';
import { keptFilesMover, reportMoved, type MoveBetween } from './kept-files-move';
import { keptMessagesMover } from './kept-messages-move';
import { PAGE_PROOFS } from './installed-page-values';
import { leaderClientAgent } from './leader-client-agent';
import { PAGE_MIRROR_STEPS } from './page-mirror-steps';

/** A file's last step reads the whole of it back before answering. */
const FILE_STEP_MS: number = 600_000;

export interface KeptThingsMove {
  /** The page's mirror steps; a move is tried at each binding too. */
  readonly steps: MirrorSteps & SignInSteps;
  /** The installed agent has the accounts: the first move. */
  toWriter(writer: InstalledAgentWriter): void;
}

export function keptThingsMove(): KeptThingsMove {
  let move: () => Promise<void> = async (): Promise<void> => undefined;
  return {
    steps: {
      ...PAGE_MIRROR_STEPS,
      watchBinding: (bound: () => void, left: () => void): (() => void) => PAGE_MIRROR_STEPS.watchBinding((): void => { bound(); void move(); }, left),
    },
    toWriter: (writer: InstalledAgentWriter): void => {
      const between: MoveBetween = {
        installed: showingAccounts(writer.standby, PAGE_PROOFS)(leaderClientAgent((): WorkspaceClient | null => websocketService.client, FILE_STEP_MS)), standby: writer.standby, leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
      };
      const moveMessages: () => Promise<void> = keptMessagesMover({
        ...between, taken: (): boolean => agentFacts.get().takesKeptMessages === true, following: writer.mirroring, settled: keptHistory.set,
      });
      const moveFiles: () => Promise<void> = keptFilesMover({
        ...between,
        taken: (): boolean => agentFacts.get().takesKeptFiles === true,
        following: writer.mirroring,
        moving: filesOnTheMove.set,
        report: reportMoved,
      });
      // The conversations first: they are what a person looks at.
      move = async (): Promise<void> => {
        // A page that has just opened is not on the agent yet, nor knows what it takes: its binding asks again.
        if (websocketService.client === null) return;
        await moveMessages().catch((e: unknown): void => console.warn('What this browser keeps of its conversations could not be read.', e));
        await moveFiles();
      };
      void move();
    },
  };
}
