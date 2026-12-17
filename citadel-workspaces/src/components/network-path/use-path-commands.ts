/**
 * Sends a pin or unpin and holds the controls while it is on its way. What the panel then shows
 * comes from the agent's PathSelection, not from here; a request that could not be sent or was
 * refused says so in a toast that offers to send it again.
 */
import { useCallback, useState } from 'react';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import type { NetworkPathAgent } from '@/lib/network-path/commands';
import type { TopologyGraph } from '@/lib/network-path/model';
import type { PathCommand } from '@/lib/network-path/selection';

export interface PathCommands {
  /** Null when nothing can be asked now: no agent support, no session, or a request on its way. */
  send: ((command: PathCommand) => void) | null;
}

export function usePathCommands(port: NetworkPathAgent | null, sessionCid: bigint | null, graph: TopologyGraph | null): PathCommands {
  const [busy, setBusy] = useState<boolean>(false);
  const send = useCallback(function sendCommand(command: PathCommand): void {
    if (port === null || sessionCid === null || graph === null) return;
    setBusy(true);
    port.send(sessionCid, command)
      .catch((error: unknown): void => {
        const title: string = command.kind === 'pin' ? 'The path was not pinned' : 'The path was not returned to Auto';
        recoveryToast(recovery('action.failed', { retry: async (): Promise<void> => { sendCommand(command); } }), { title, description: describeFailure(error, 'The agent did not say why.') });
      })
      .finally((): void => setBusy(false));
  }, [port, sessionCid, graph]);
  return { send: port === null || sessionCid === null || graph === null || busy ? null : send };
}
