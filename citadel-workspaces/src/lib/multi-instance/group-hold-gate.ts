/**
 * The leader's group holds (group-holds.ts), wired: one record for the page, emptied when this
 * tab becomes leader (the tabs then declare again), and a closed tab's holds released when the
 * leader learns it is gone (`instance:departed`).
 *
 * Both roads a request takes to the socket go through `heldAtLeader`: the leader's own requests
 * (send-request.ts) and a follower's (leader-outbound-handler.ts), each with the tab it came from.
 */
import { eventEmitter } from '../event-emitter';
import { errorLog } from '@/lib/debug-config';
import { extractRequestId } from './message-routing';
import { GroupHolds, gateGroupRequest } from './group-holds';
import { instanceInboundRouter } from './instance-inbound-router';

const holds: GroupHolds = new GroupHolds();

eventEmitter.on('instance:leader-changed', (data: { isLeader: boolean }): void => {
  if (!data.isLeader) holds.clear();
});
eventEmitter.on('instance:departed', (data: { instanceId: string }): void => holds.dropTab(data.instanceId));

/** Whether the leader dealt with `payload` from `tab` itself; a kept leave is answered to `tab`. */
export function heldAtLeader(payload: Record<string, unknown>, tab: string): boolean {
  return gateGroupRequest(holds, payload, tab, (answer: Record<string, unknown>): void => {
    const requestId: string | null = extractRequestId(answer);
    // Registered here too: a follower's request may reach this gate before the router's own
    // listener has recorded where its answer goes.
    if (requestId !== null) instanceInboundRouter.registerPendingRequest(requestId, tab, 'GroupLeave');
    // False only when this tab stopped leading meanwhile: the tab's leave then goes unanswered and
    // times out, which its port already treats as settled (topic-port.ts `leave`).
    if (!instanceInboundRouter.routeMessage(answer)) errorLog('GroupHolds', 'a kept leave could not be answered: this tab no longer leads', requestId);
  });
}
