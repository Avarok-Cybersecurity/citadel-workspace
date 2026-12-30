/** The wait between two asks for a media session while the two devices have no path yet. */

import type { CallManagerInternals } from './call-manager-internals';
import { eventEmitter } from '@/lib/event-emitter';
import { PATH_CHANGED_EVENT, type PathChange } from '@/lib/p2p-auto-connect-service/path-changes';

/** Resolves after `delayMs`, or as soon as the agent reports a path to `cid` that carries calls. */
export async function pathOrDelay(m: CallManagerInternals, cid: bigint, delayMs: number): Promise<void> {
  const release: (() => void)[] = [];
  await new Promise<void>((resolve: () => void): void => {
    release.push(eventEmitter.on<PathChange>(PATH_CHANGED_EVENT, (change: PathChange): void => {
      if (change.cid === m.selfCid && change.peerCid === cid && change.route.path !== 'server_relay') resolve();
    }));
    release.push(m.schedule(resolve, delayMs));
  });
  release.forEach((stop: () => void): void => stop());
}
