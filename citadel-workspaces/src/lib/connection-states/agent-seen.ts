/**
 * Whether an installed agent has ever answered on this device.
 *
 * The connection dialog offers install help only to a device that never reached an agent: one
 * that has is installed and simply not running, and download steps there sent people to
 * reinstall a working agent (owner-approved redesign, 2026-12-13). Recorded on every successful
 * connection to the installed (loopback) agent; the in-page agent does not count, since it says
 * nothing about what is installed.
 *
 * Pure over its ports (SBIO): the device binding is agent-seen-device.ts.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';

/** `unknown` until the record has been read; a read that fails leaves it unknown. */
export type AgentSeen = 'unknown' | 'seen' | 'never';

export const AGENT_SEEN_KEY: string = 'agentSeenAt';

export const agentSeen: ValueStore<AgentSeen> = createValueStore<AgentSeen>('agent-seen', 'unknown');

export interface AgentSeenPorts {
  read: () => Promise<unknown>;
  write: (at: number) => Promise<void>;
  now: () => number;
  report: (what: string, error: unknown) => void;
}

/** What a stored record means: a time when one was written, anything else nothing. */
export function seenFromRecord(record: unknown): AgentSeen {
  return typeof record === 'number' && Number.isFinite(record) ? 'seen' : 'never';
}

export async function loadAgentSeen(ports: AgentSeenPorts, store: ValueStore<AgentSeen>): Promise<void> {
  try {
    const record: unknown = await ports.read();
    // A connection that succeeded while the read was in flight has already said `seen`.
    if (store.get() !== 'seen') store.set(seenFromRecord(record));
  } catch (error: unknown) {
    ports.report('could not read whether an agent was seen on this device', error);
  }
}

export async function recordAgentSeen(ports: AgentSeenPorts, store: ValueStore<AgentSeen>): Promise<void> {
  store.set('seen');
  try {
    await ports.write(ports.now());
  } catch (error: unknown) {
    ports.report('could not record that an agent was seen on this device', error);
  }
}

export interface AgentSeenDeps {
  on: (event: string, handler: (payload: unknown) => void) => void;
  /** How this page reaches its agent now (agent-mode.ts). */
  mode: () => AgentMode;
  ports: AgentSeenPorts;
  store: ValueStore<AgentSeen>;
}

export function installAgentSeen(deps: AgentSeenDeps): void {
  void loadAgentSeen(deps.ports, deps.store);
  deps.on('on-ws-connection-success', (): void => {
    if (deps.mode() === 'loopback') void recordAgentSeen(deps.ports, deps.store);
  });
}
