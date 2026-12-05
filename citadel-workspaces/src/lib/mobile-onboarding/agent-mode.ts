/**
 * Which agent this page is talking to, once the transport is chosen: the installed one on
 * loopback, or the in-page one in a worker. Read by what differs between the two (the download
 * chip, the update strip). In the leader it follows transport-readiness's ready transport
 * (websocket-service/index.ts); a follower hears it from the leader (agent-mode-relay.ts).
 *
 * `undecided` until then, and in a follower tab, which reaches the agent through the leader.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

export type AgentMode = 'undecided' | 'loopback' | 'worker';

export const agentMode: ValueStore<AgentMode> = createValueStore<AgentMode>('agent-mode', 'undecided');
