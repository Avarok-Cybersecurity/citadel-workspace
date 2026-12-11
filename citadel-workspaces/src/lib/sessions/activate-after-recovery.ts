/**
 * Starting a session again after the in-page agent that held it died.
 *
 * A request sent while its replacement is still signing the session in is answered "not found",
 * and the page stops asking who is there (p2p-registration-service `sessionGone`). Only
 * `session:activated` starts that again, and only signing in or reloading the page sent one: the
 * session came back and its people list stayed as it was, with nobody new reachable. The same
 * activation reopens peer connections, which otherwise waits for the other side to do it.
 *
 * Each tab activates its own session, on the claim every tab hears (claim-relay.ts). An installed
 * agent outlives a lost socket, and its sessions with it, so nothing is activated there.
 */
import { SESSION_CLAIMED, type ClaimedEvent } from '@/lib/multi-instance/claim-relay';
import type { AgentSocketState } from '@/lib/multi-instance/agent-socket-state';
import type { SessionActivatedEvent } from '@/lib/session-startup-service';
import type { TabUserContext } from '@/lib/tab-context';

export type Activation = SessionActivatedEvent;

export interface ActivationAfterRecoveryDeps {
  on: (event: string, handler: (payload: unknown) => void) => void;
  inPageAgent: () => boolean;
  selection: () => Promise<TabUserContext | null>;
  activate: (event: Activation) => void;
  reportFailure: (error: unknown) => void;
}

export function installActivationAfterRecovery(deps: ActivationAfterRecoveryDeps): void {
  let agentDied: boolean = false;

  const activateIfOurs = async (cid: bigint): Promise<void> => {
    const tab: TabUserContext | null = await deps.selection();
    if (!agentDied || tab?.selectedCid !== cid || !tab.selectedUsername || !tab.selectedServerAddress) return;
    agentDied = false;
    deps.activate({
      cid: cid.toString(), username: tab.selectedUsername, serverAddress: tab.selectedServerAddress, activationType: 'claim',
    });
  };

  deps.on('agent-socket-state', (payload: unknown): void => {
    if (!(payload as AgentSocketState).up && deps.inPageAgent()) agentDied = true;
  });
  deps.on(SESSION_CLAIMED, (payload: unknown): void => {
    if (agentDied) activateIfOurs((payload as ClaimedEvent).cid).catch(deps.reportFailure);
  });
}
