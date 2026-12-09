/**
 * Every tab learns how the agent runs from the leader.
 *
 * Only the leader resolves the transport (resolve-agent-transport.ts), so only its agentMode left
 * 'undecided' -- and the download chip, which shows in 'worker' mode only, never appeared in a
 * follower tab. The leader broadcasts each change, and repeats the mode as it stands whenever a tab
 * registers, so one that starts later hears it too. A follower applies it in
 * channel-message-dispatch.ts.
 */
import type { ValueStore } from '../value-store';
import type { AgentMode } from '../mobile-onboarding/agent-mode';

type Decided = Exclude<AgentMode, 'undecided'>;

export interface AgentModeRelayDeps {
  store: ValueStore<AgentMode>;
  isLeader: () => boolean;
  on: (event: string, handler: (payload: unknown) => void) => void;
  /** Tell every other tab. */
  send: (mode: Decided) => void;
}

export function installAgentModeRelay(deps: AgentModeRelayDeps): void {
  const tell = (): void => {
    const mode: AgentMode = deps.store.get();
    if (deps.isLeader() && mode !== 'undecided') deps.send(mode);
  };
  deps.store.subscribe(tell);
  deps.on('instance:registered', tell);
}

/** What an 'agent-mode' channel message says, or null for a malformed or undecided one. */
export function agentModeFromChannel(payload: unknown): Decided | null {
  const mode: unknown = (payload as { mode?: unknown } | null | undefined)?.mode;
  return mode === 'worker' || mode === 'loopback' ? mode : null;
}
