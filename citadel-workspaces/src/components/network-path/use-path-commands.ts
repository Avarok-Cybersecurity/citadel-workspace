/**
 * Sends a pin or unpin and holds the controls while it is on its way. What the panel then shows
 * comes from the agent's PathSelection, not from here, so a refused pin leaves the class in Auto.
 * The agent refuses pins no path can honour (media on the server relay, any volunteer path): that
 * reason belongs beside the row that asked, so a pin's failure is held for the panel to show there.
 * An unpin that fails says so in a toast that offers to send it again.
 */
import { useCallback, useState } from 'react';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { PathCategory, TopologyGraph, TrafficClass } from '@/lib/network-path/model';
import type { PathCommand } from '@/lib/network-path/selection';

/** The last pin the agent refused, and why; cleared when anything is asked again. */
export interface PathRefusal {
  peerCid: bigint;
  cls: TrafficClass;
  category: PathCategory;
  reason: string;
}

export interface PathCommands {
  /** Null when nothing can be asked now: no agent support, no session, or a request on its way. */
  send: ((command: PathCommand) => void) | null;
  refusal: PathRefusal | null;
  dismissRefusal: () => void;
}

/** An unpin the agent refused, or never answered: the choice is still in force. Offers to ask again. */
export function sayStillChosen(again: () => void, reason: string): void {
  recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { again(); } }), { title: 'The route is still the one you chose', description: reason });
}

export function usePathCommands(port: NetworkPathAgent | null, sessionCid: bigint | null, graph: TopologyGraph | null): PathCommands {
  const [busy, setBusy] = useState<boolean>(false);
  const [refusal, setRefusal] = useState<PathRefusal | null>(null);
  const send: (command: PathCommand) => void = useCallback(function sendCommand(command: PathCommand): void {
    if (port === null || sessionCid === null || graph === null) return;
    setBusy(true);
    setRefusal(null);
    port.send(sessionCid, command)
      .catch((error: unknown): void => {
        const reason: string = describeFailure(error, 'The agent did not say why.');
        if (command.kind === 'pin') {
          setRefusal({ peerCid: command.peerCid, cls: command.cls, category: command.category, reason });
          return;
        }
        sayStillChosen((): void => sendCommand(command), reason);
      })
      .finally((): void => setBusy(false));
  }, [port, sessionCid, graph]);
  return { send: port === null || sessionCid === null || graph === null || busy ? null : send, refusal, dismissRefusal: useCallback((): void => setRefusal(null), []) };
}
