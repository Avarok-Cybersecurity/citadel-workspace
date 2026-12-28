import { describe, expect, it } from 'vitest';
import { createValueStore, type ValueStore } from '../../value-store';
import type { AgentMode } from '../../mobile-onboarding/agent-mode';
import { agentModeFromChannel, installAgentModeRelay, refusedFromChannel } from '../agent-mode-relay';

type Handler = (payload: unknown) => void;

interface Tab { store: ValueStore<AgentMode>; refuses: ValueStore<boolean>; sent: AgentMode[]; saidRefused: boolean[]; fire: (event: string, payload: unknown) => void }

function leaderTab(isLeader: boolean): Tab {
  const store: ValueStore<AgentMode> = createValueStore<AgentMode>('agent-mode-test', 'undecided');
  const refuses: ValueStore<boolean> = createValueStore<boolean>('agent-refuses-test', false);
  const sent: AgentMode[] = [];
  const saidRefused: boolean[] = [];
  const handlers: Map<string, Handler[]> = new Map();
  installAgentModeRelay({
    store,
    refuses,
    isLeader: (): boolean => isLeader,
    on: (event: string, handler: Handler): void => { handlers.set(event, [...(handlers.get(event) ?? []), handler]); },
    send: (mode: AgentMode, refused: boolean): void => { sent.push(mode); saidRefused.push(refused); },
  });
  return { store, refuses, sent, saidRefused, fire: (event: string, payload: unknown): void => { for (const h of handlers.get(event) ?? []) h(payload); } };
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

  it('every tab hears that the agent refuses the leader, and when it no longer does', () => {
    const tab: Tab = leaderTab(true);
    tab.refuses.set(true);
    expect(tab.sent, 'nothing before the leader has decided').toEqual([]);
    tab.store.set('worker');
    tab.refuses.set(false);
    expect(tab.saidRefused).toEqual([true, false]);
    expect(refusedFromChannel({ mode: 'worker', refused: true })).toBe(true);
    expect(refusedFromChannel({ mode: 'worker' }), 'a leader on an older page').toBe(false);
  });

  it('reads only a mode the leader could have decided', () => {
    expect(agentModeFromChannel({ mode: 'worker' })).toBe('worker');
    expect(agentModeFromChannel({ mode: 'loopback' })).toBe('loopback');
    expect(agentModeFromChannel({ mode: 'undecided' })).toBeNull();
    expect(agentModeFromChannel({ mode: 'anything' })).toBeNull();
    expect(agentModeFromChannel(null)).toBeNull();
  });
});
