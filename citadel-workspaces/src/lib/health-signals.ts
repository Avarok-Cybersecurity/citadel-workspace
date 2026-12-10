/**
 * What the agent-health reading depends on, and where each change is announced.
 *
 * `canSendRequests` reads four things, and each says when it changes:
 * - the service's client handle and initialised flag: announced by the write (announced-state.ts);
 * - whether this tab leads: 'instance:state-changed', emitted once the manager holds the new role;
 * - whether the leader's socket is up, as a follower sees it: 'agent-socket-state'.
 * A fifth input added to `canSendRequests` belongs here too, or health stops following it.
 */
import { websocketService } from './websocket-service';
import { eventEmitter } from './event-emitter';
import type { HealthSignals } from './health-monitor';

export const pageHealthSignals: HealthSignals = {
  canReach: (): boolean => websocketService.canSendRequests(),
  subscribe: (onChange: () => void): (() => void) => {
    const stops: Array<() => void> = [
      websocketService.subscribeToState(onChange),
      eventEmitter.on('instance:state-changed', onChange),
      eventEmitter.on('agent-socket-state', onChange),
    ];
    return (): void => { for (const stop of stops) stop(); };
  },
};
