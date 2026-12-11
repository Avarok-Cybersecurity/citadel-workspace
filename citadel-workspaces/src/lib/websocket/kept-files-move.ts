/**
 * The files this browser kept, moved to the installed agent in the background once it is the
 * writer (citadel-internal-service docs/AGENT-HANDOVER.md, "Files"). One move at a time; what
 * could not be moved stays in this browser and is tried again when the page next meets the agent.
 */
import { mirrorInstalledAgent, moveKeptFiles, type HandoverPort, type KeptFileLeft, type KeptFilesMoved } from 'citadel-internal-service-wasm-client';

export interface KeptFilesMoveDeps {
  /** Whether the installed agent bound now takes files: one from before it did does not. */
  readonly taken: () => boolean;
  readonly installed: HandoverPort;
  readonly standby: HandoverPort;
  readonly leaseTtlMs: number;
  /** Whether the installed agent is still this page's writer. */
  readonly following: () => boolean;
  /** Told when a move begins and when it is over. */
  readonly moving: (now: boolean) => void;
  readonly report: (result: KeptFilesMoved) => void;
}

/** Returns what starts a move; asked while one runs, it does nothing. */
export function keptFilesMover(deps: KeptFilesMoveDeps): () => Promise<void> {
  let moving: boolean = false;
  return async (): Promise<void> => {
    if (moving || !deps.taken() || !deps.following()) return;
    moving = true;
    deps.moving(true);
    try {
      deps.report(await moveKeptFiles({
        standby: deps.standby,
        installed: deps.installed,
        mirror: () => mirrorInstalledAgent(deps.installed, deps.standby, BigInt(deps.leaseTtlMs)),
        stopped: (): boolean => !deps.following(),
      }));
    } catch (error: unknown) {
      console.warn('This browser’s files were not moved to the Citadel Agent; they stay here until the next try.', error);
    } finally {
      moving = false;
      deps.moving(false);
    }
  };
}

export function reportMoved({ moved, left }: KeptFilesMoved): void {
  if (left.length === 0) return;
  // No names: a file's name is the person's, and this is a log.
  console.warn(`${moved.length} file(s) moved to the Citadel Agent; ${left.length} still in this browser.`, left.map((l: KeptFileLeft): string => l.why));
}
