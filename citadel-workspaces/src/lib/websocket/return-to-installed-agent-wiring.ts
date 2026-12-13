/**
 * The return (mobile-onboarding/return-to-installed-agent.ts) bound to this page. Loaded by
 * resolve-agent-transport.ts once the page's client is open on the installed agent and before it
 * carries anything else, and only where this browser may have run an agent itself.
 */
import type { HandoverPort, InPageAgent, InternalServiceRequest, InternalServiceResponse } from 'citadel-internal-service-wasm-client';
import type { WorkspaceClient } from 'citadel-workspace-client-ts';
import type { InstalledAgentWriter } from '../mobile-onboarding/installed-agent-writer';
import { isStoreHeld } from '../mobile-onboarding/held-store';
import { returnThisPage } from '../mobile-onboarding/return-to-installed-agent';
import { BrowserStoreUnreadError, unreadBrowserStore } from '../mobile-onboarding/unread-browser-store';
import { websocketService } from '../websocket-service';
import { leaderClientAgent } from './leader-client-agent';
import { saysTheBrowserKeepsTheAccounts } from './handover-not-done';
import { keptThingsMove, type KeptThingsMove } from './kept-things-move';
import { installedPageValues } from './installed-page-values';

/**
 * The installed agent as the writer, `null` where there was nothing to give, or
 * `browser-keeps-them` after saying so: what it had still to send goes out from here.
 */
export async function bringBackOnThisPage(inPage: InPageAgent, installed: HandoverPort): Promise<InstalledAgentWriter | null | 'browser-keeps-them'> {
  const page: HandoverPort = leaderClientAgent((): WorkspaceClient | null => websocketService.client);
  // The service has the client only once it is reported up, which the first mirror may precede.
  const boundAgent: HandoverPort = {
    request: (r: InternalServiceRequest): Promise<InternalServiceResponse> => (websocketService.client === null ? installed : page).request(r),
  };
  const kept: KeptThingsMove = keptThingsMove();
  return returnThisPage({ inPage, installed, boundAgent, goesOnWithoutIt: unreadBrowserStore.goesOnWithoutIt, installedPageValues, ...kept.steps }).then((writer: InstalledAgentWriter | null): InstalledAgentWriter | null => {
    if (writer !== null) kept.toWriter(writer);
    return writer;
  }).catch((error: unknown): 'browser-keeps-them' => {
    if (isStoreHeld(error) || error instanceof BrowserStoreUnreadError) throw error;
    saysTheBrowserKeepsTheAccounts(error);
    return 'browser-keeps-them';
  });
}
