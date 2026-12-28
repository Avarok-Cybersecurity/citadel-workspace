/**
 * This page's agent presence (agent-presence.ts), fed by the page's dials of the installed agent
 * (page-loopback.ts) and its ready transports (websocket-service/index.ts). Only the leader dials
 * and chooses, so only the leader's moves; it decides nothing the other tabs show.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { agentRefusesThisPage } from './agent-refusal';
import { nextPresence, UNKNOWN, type AgentPresence, type PresenceEvent } from './agent-presence';

export interface PresenceTracker {
  get(): AgentPresence;
  observe(event: PresenceEvent): void;
}

export function presenceTracker(store: ValueStore<AgentPresence>): PresenceTracker {
  return {
    get: store.get,
    observe: (event: PresenceEvent): void => {
      const next: AgentPresence = nextPresence(store.get(), event);
      if (next !== store.get()) store.set(next);
    },
  };
}

const tracked: PresenceTracker = presenceTracker(createValueStore<AgentPresence>('agent-presence', UNKNOWN));

export const agentPresence: PresenceTracker = {
  get: tracked.get,
  observe: (event: PresenceEvent): void => {
    if (event.kind === 'dialled') agentRefusesThisPage.set(event.result === 'not-yours');
    tracked.observe(event);
  },
};
