import { useSyncExternalStore } from 'react';
import { transportReadiness, type TransportReadiness } from '@/lib/mobile-onboarding/transport-readiness';

/**
 * Whether a door that needs the agent may open: false only once this tab's transport has failed.
 *
 * Not the health poll (use-service-health.ts). That reads "can a request go out this instant",
 * which is false whenever this tab is choosing a transport -- the in-page agent starting, a
 * handover, a leader change, a lost socket being replaced -- and a gate on it closed the sign-in
 * under a user who had just pressed it. A press in those windows is not refused: it waits in the
 * request queue (agent-request-queue.ts) and the control shows it is waiting (use-agent-action.ts).
 * Only a failure is final enough to send the user to the dialog that explains it.
 */
export function useAgentReachable(): boolean {
  const state: TransportReadiness = useSyncExternalStore(transportReadiness.subscribe, transportReadiness.get);
  return state.kind !== 'failed';
}
