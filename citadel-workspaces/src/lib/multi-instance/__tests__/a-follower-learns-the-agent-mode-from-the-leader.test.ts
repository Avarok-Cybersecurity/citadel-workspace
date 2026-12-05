import { describe, expect, it } from 'vitest';
import { createValueStore, type ValueStore } from '../../value-store';
import type { AgentMode } from '../../mobile-onboarding/agent-mode';
import { agentModeFromChannel, installAgentModeRelay } from '../agent-mode-relay';

type Handler = (payload: unknown) => void;

interface Tab { store: ValueStore<AgentMode>; sent: AgentMode[]; fire: (event: string, payload: unknown) => void }

function leaderTab(isLeader: boolean): Tab {
  const store: ValueStore<AgentMode> = createValueStore<AgentMode>('agent-mode-test', 'undecided');
  const sent: AgentMode[] = [];
  const handlers: Map<string, Handler[]> = new Map();
  installAgentModeRelay({
    store,
    isLeader: (): boolean => isLeader,
    on: (event: string, handler: Handler): void => { handlers.set(event, [...(handlers.get(event) ?? []), handler]); },
    send: (mode: AgentMode): void => { sent.push(mode); },
  });
  return { store, sent, fire: (event: string, payload: unknown): void => { for (const h of handlers.get(event) ?? []) h(payload); } };
}

describe('a follower learns how the agent runs from the leader', () => {
  it('the leader tells every tab each time its mode changes', () => {
    const tab: Tab = leaderTab(true);
    tab.store.set('worker');
    tab.store.set('loopback');
    expect(tab.sent).toEqual(['worker', 'loopback']);
  });

  it('a tab that starts later hears the mode as it stands', () => {
    const tab: Tab = leaderTab(true);
    tab.store.set('worker');
    tab.fire('instance:registered', { instanceId: 'later', cid: null });
    expect(tab.sent).toEqual(['worker', 'worker']);
  });

  it('nothing is said before the leader has decided', () => {
    const tab: Tab = leaderTab(true);
    tab.fire('instance:registered', { instanceId: 'later', cid: null });
    expect(tab.sent).toEqual([]);
  });

  it('a follower never speaks for the leader', () => {
    const tab: Tab = leaderTab(false);
    tab.store.set('worker');
    tab.fire('instance:registered', { instanceId: 'later', cid: null });
    expect(tab.sent).toEqual([]);
  });

  it('reads only a mode the leader could have decided', () => {
    expect(agentModeFromChannel({ mode: 'worker' })).toBe('worker');
    expect(agentModeFromChannel({ mode: 'loopback' })).toBe('loopback');
    expect(agentModeFromChannel({ mode: 'undecided' })).toBeNull();
    expect(agentModeFromChannel({ mode: 'anything' })).toBeNull();
    expect(agentModeFromChannel(null)).toBeNull();
  });
});
