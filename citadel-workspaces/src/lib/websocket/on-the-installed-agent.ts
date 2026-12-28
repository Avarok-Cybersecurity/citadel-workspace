/**
 * What a tab does only once it has been on the installed agent, loaded then (page-session-keeper.ts):
 * it keeps the sessions signed in there, and leaves an agent that hangs.
 */
import { dialItAgain } from '../mobile-onboarding/page-loopback';
import type { PageSessions } from '../mobile-onboarding/page-sessions';
import { transportReadiness } from '../mobile-onboarding/transport-readiness';
import { instanceManager } from '../multi-instance';
import { websocketService } from '../websocket-service';
import { leaveASilentAgent } from './leave-a-silent-agent';
import { pageSessions as keptHere } from './page-sessions-wiring';

/** Called once a tab. */
export function pageSessions(): PageSessions {
  leaveASilentAgent({
    readiness: transportReadiness,
    leads: (): boolean => instanceManager.isLeader,
    client: () => websocketService.getClient(),
    dial: dialItAgain,
  });
  return keptHere();
}
