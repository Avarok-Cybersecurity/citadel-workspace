/**
 * The service's request queue (mobile-onboarding/agent-request-queue.ts), bound to this page:
 * its transport readiness, the service's init as the way to ask for a transport, and the
 * instance manager's word on whether this tab leads.
 *
 * One queue per service, made on first use, so every path out — the tab's own requests and those
 * the leader sends for followers — waits in the same line.
 */
import type { InternalServiceRequest, WorkspaceClient } from 'citadel-workspace-client-ts';
import { createAgentRequestQueue, type AgentRequestQueue } from '../mobile-onboarding/agent-request-queue';
import { transportReadiness } from '../mobile-onboarding/transport-readiness';
import { instanceManager } from '../multi-instance/instance-manager';
import { NoLongerLeadingError } from '../multi-instance/no-longer-leading';
import { openOnceTheWindowCloses } from '../websocket/reconnect-backoff';

export interface QueuedService {
  init(): Promise<void>;
  client: WorkspaceClient | null;
}

const pageSleep = (ms: number): Promise<void> => new Promise<void>((resolve: () => void): void => { setTimeout(resolve, ms); });

const queues: WeakMap<QueuedService, AgentRequestQueue> = new WeakMap<QueuedService, AgentRequestQueue>();

export function agentRequestsOf(service: QueuedService): AgentRequestQueue {
  const known: AgentRequestQueue | undefined = queues.get(service);
  if (known !== undefined) return known;
  const made: AgentRequestQueue = createAgentRequestQueue({
    readiness: transportReadiness,
    start: (): Promise<void> => openOnceTheWindowCloses((): Promise<void> => service.init(), pageSleep),
    followsLeader: (): boolean => !instanceManager.isLeader,
  });
  queues.set(service, made);
  return made;
}

/** On the client the service holds when the request's turn comes: a handover may have replaced it. */
export function sendOnTheLeaderClient(service: QueuedService, request: Record<string, unknown>): Promise<void> {
  if (!instanceManager.isLeader) return Promise.reject(new NoLongerLeadingError());
  const client: WorkspaceClient | null = service.client;
  if (client === null) return Promise.reject(new Error('WebSocket client not available (leader without client)'));
  return client.sendDirectToInternalService(request as InternalServiceRequest);
}
