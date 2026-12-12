/** The files this browser kept, moved to the installed agent (kept-move.ts says when). */
import { mirrorInstalledAgent, moveKeptFiles, type HandoverPort, type KeptFileLeft, type KeptFilesMoved } from 'citadel-internal-service-wasm-client';
import { keptMover, reportLeft, type KeptMoveDeps } from './kept-move';

/** The two agents a move is between, and the lease each mirror in it renews. */
export interface MoveBetween {
  readonly installed: HandoverPort;
  readonly standby: HandoverPort;
  readonly leaseTtlMs: number;
}

export interface KeptFilesMoveDeps extends MoveBetween, Pick<KeptMoveDeps<KeptFilesMoved>, 'taken' | 'following' | 'moving' | 'report'> {}

export function keptFilesMover({ installed, standby, leaseTtlMs, ...deps }: KeptFilesMoveDeps): () => Promise<void> {
  return keptMover<KeptFilesMoved>({
    ...deps,
    what: 'files',
    run: (): Promise<KeptFilesMoved> => moveKeptFiles({
      standby, installed, mirror: () => mirrorInstalledAgent(installed, standby, BigInt(leaseTtlMs)), stopped: (): boolean => !deps.following(),
    }),
  });
}

export const reportMoved = ({ moved, left }: KeptFilesMoved): void => reportLeft('files', moved.length, left.map((l: KeptFileLeft): string => l.why));
