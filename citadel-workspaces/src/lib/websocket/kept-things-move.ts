/**
 * What this browser kept for itself, moved to the installed agent once that is this page's writer,
 * and tried again each time the page is back on it (citadel-internal-service docs/AGENT-HANDOVER.md).
 */
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import { agentFacts } from '../agent-update/agent-facts';
import { IN_PAGE_AGENT } from '../mobile-onboarding/in-page-agent';
import type { SignInSteps } from '../mobile-onboarding/installed-agent-handover';
import type { InstalledAgentWriter, MirrorSteps } from '../mobile-onboarding/installed-agent-writer';
import { filesOnTheMove } from '../received-files/files-on-the-move';
import { websocketService } from '../websocket-service';
import { keptFilesMover, reportMoved } from './kept-files-move';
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
      move = keptFilesMover({
        taken: (): boolean => websocketService.client !== null && agentFacts.get().takesKeptFiles === true,
        installed: leaderClientAgent((): WorkspaceClient | null => websocketService.client, FILE_STEP_MS),
        standby: writer.standby,
        leaseTtlMs: IN_PAGE_AGENT.leaseTtlMs,
        following: writer.mirroring,
        moving: filesOnTheMove.set,
        report: reportMoved,
      });
      void move();
    },
  };
}
