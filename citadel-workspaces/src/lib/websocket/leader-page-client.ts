/** The leader's WorkspaceClient, as the page's transport choice opens and closes it. */
import { WorkspaceClient, type WorkspaceClientConfig } from 'citadel-workspace-client-ts';
import type { AgentTransport, HandoverPort } from 'citadel-internal-service-wasm-client';
import type { PageClient } from '../mobile-onboarding/resolve-agent-transport';
import { leaderClientAgent } from './leader-client-agent';
import { closeLeaderSocket } from './leader-socket-teardown';

export function leaderPageClient(configFor: (transport: AgentTransport) => WorkspaceClientConfig): PageClient<WorkspaceClient> {
  return {
    build: (transport: AgentTransport): WorkspaceClient => new WorkspaceClient(configFor(transport)),
    open: (client: WorkspaceClient): Promise<void> => client.init(),
    close: closeLeaderSocket,
    agent: (client: WorkspaceClient): HandoverPort => leaderClientAgent((): WorkspaceClient => client),
  };
}
