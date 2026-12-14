/** The agent-seen record (agent-seen.ts) as this browser keeps it: the keyValue store in IndexedDB. */
import { dbGet, dbPut } from '@/lib/storage-utils';
import { debugLog } from '@/lib/debug-config';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { AGENT_SEEN_KEY, agentSeen, installAgentSeen, type AgentSeenPorts } from './agent-seen';

export const DEVICE_AGENT_SEEN: AgentSeenPorts = {
  read: (): Promise<unknown> => dbGet<unknown>('keyValue', AGENT_SEEN_KEY),
  write: (at: number): Promise<void> => dbPut('keyValue', AGENT_SEEN_KEY, at),
  now: (): number => Date.now(),
  // Not an error log: an unreadable record leaves the state unknown, which shows no install help.
  report: (what: string, error: unknown): void => debugLog('AgentSeen', what, error),
};

export function installAgentSeenRecord(deps: {
  on: (event: string, handler: (payload: unknown) => void) => void;
  mode: () => AgentMode;
}): void {
  installAgentSeen({ ...deps, ports: DEVICE_AGENT_SEEN, store: agentSeen });
}
