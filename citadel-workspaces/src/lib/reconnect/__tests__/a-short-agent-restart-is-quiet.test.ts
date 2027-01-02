/**
 * The escalation (owner-approved 2026-12-13) on a clock the test turns, over the events the socket
 * layer emits: nothing under 1 s, the pill to 20 s (during an update, as long as the restart may
 * take: RESTART_DEADLINE_MS), then the dialog's turn;
 * "Connected" for 2 s when the agent answers after anything was shown.
 */
import { describe, it, expect } from 'vitest';
import {
  AGENT_CONNECTED_PILL_MS, AGENT_PILL_DELAY_MS, AGENT_UPDATE_GRACE_MS,
  installAgentRestartNotice, isWithinGrace, type AgentLossNotice,
} from '../agent-restart';
import { AGENT_GRACE_MS } from '../agent-grace';
import { RESTART_DEADLINE_MS } from '@/lib/agent-update/restart-flow';

interface World {
  emit: (event: string, payload?: unknown) => void;
  shown: () => AgentLossNotice['kind'];
  notice: () => AgentLossNotice;
  /** Moves the clock on by `ms`, running whatever falls due. */
  wait: (ms: number) => void;
}

// Most losses are not updates; the update case passes true.
function world(updating: boolean = false): World {
  const handlers: Map<string, (payload: unknown) => void> = new Map();
  let notice: AgentLossNotice = { kind: 'none' };
  let now: number = 0;
  let timers: Array<{ at: number; run: () => void; live: boolean }> = [];
  installAgentRestartNotice({
    on: (event: string, handler: (payload: unknown) => void): void => { handlers.set(event, handler); },
    after: (run: () => void, ms: number): (() => void) => {
      const timer: { at: number; run: () => void; live: boolean } = { at: now + ms, run, live: true };
      timers.push(timer);
      return (): void => { timer.live = false; };
    },
    show: (next: AgentLossNotice): void => { notice = next; },
    updating: (): boolean => updating,
  });
  return {
    emit: (event: string, payload?: unknown): void => { handlers.get(event)?.(payload); },
    shown: (): AgentLossNotice['kind'] => notice.kind,
    notice: (): AgentLossNotice => notice,
    wait: (ms: number): void => {
      now += ms;
      const due: Array<{ at: number; run: () => void; live: boolean }> = timers.filter((t) => t.live && t.at <= now).sort((a, b) => a.at - b.at);
      timers = timers.filter((t) => !due.includes(t));
      for (const t of due) if (t.live) t.run();
    },
  };
}

const connectedThenLost = (w: World, event: string = 'websocket-disconnected', payload?: unknown): void => {
  w.emit('on-ws-connection-success');
  w.emit(event, payload);
};

describe('an agent lost and back', () => {
  it('waits the approved times: 1 s, 20 s, the whole restart during an update, 2 s of Connected', () => {
    expect([AGENT_PILL_DELAY_MS, AGENT_GRACE_MS, AGENT_UPDATE_GRACE_MS, AGENT_CONNECTED_PILL_MS]).toEqual([1_000, 20_000, 120_000, 2_000]);
  });

  it.each<[string, unknown]>([
    ['connection-failure', { error: 'x' }], ['websocket-disconnected', undefined], ['agent-socket-state', { up: false }],
  ])('shows nothing for the first second after %s, and nothing once it is back within it', (event: string, payload: unknown) => {
    const w: World = world();
    connectedThenLost(w, event, payload);
    expect(w.shown()).toBe('quiet');
    w.wait(AGENT_PILL_DELAY_MS - 1);
    expect(w.shown()).toBe('quiet');
    w.emit('on-ws-connection-success');
    expect(w.shown()).toBe('none');
  });

  it('shows the pill from 1 s to 20 s, then hands over to the dialog', () => {
    const w: World = world();
    connectedThenLost(w);
    w.wait(AGENT_PILL_DELAY_MS);
    expect(w.notice()).toEqual({ kind: 'pill', updating: false });
    w.wait(AGENT_GRACE_MS - AGENT_PILL_DELAY_MS - 1);
    expect(w.shown()).toBe('pill');
    w.wait(1);
    expect(w.shown()).toBe('escalated');
  });

  it('waits out the whole restart while an update is installing, saying so', () => {
    const w: World = world(true);
    connectedThenLost(w);
    w.wait(AGENT_PILL_DELAY_MS);
    expect(w.notice()).toEqual({ kind: 'pill', updating: true });
    w.wait(AGENT_GRACE_MS);
    expect(w.shown()).toBe('pill');
    w.wait(AGENT_UPDATE_GRACE_MS - AGENT_GRACE_MS - AGENT_PILL_DELAY_MS);
    expect(w.shown()).toBe('escalated');
  });

  it('does not open the dialog on an update the restart is still waiting for', () => {
    // The restart gives the new agent RESTART_DEADLINE_MS; one moment before it, the pill still speaks.
    const w: World = world(true);
    connectedThenLost(w);
    w.wait(RESTART_DEADLINE_MS - 1);
    expect(w.notice()).toEqual({ kind: 'pill', updating: true });
    w.wait(1);
    expect(w.shown()).toBe('escalated');
  });

  it('says Connected for 2 s when the agent answers after the pill showed', () => {
    const w: World = world();
    connectedThenLost(w);
    w.wait(AGENT_PILL_DELAY_MS);
    w.emit('on-ws-connection-success');
    expect(w.shown()).toBe('connected');
    w.wait(AGENT_CONNECTED_PILL_MS - 1);
    expect(w.shown()).toBe('connected');
    w.wait(1);
    expect(w.shown()).toBe('none');
  });

  it.each<[string, string, unknown, string, unknown]>([
    ['the socket state, then the connection', 'agent-socket-state', { up: true }, 'on-ws-connection-success', undefined],
    ['the connection, then the socket state', 'on-ws-connection-success', undefined, 'agent-socket-state', { up: true }],
  ])('still hides Connected after 2 s when it hears the agent is back twice: %s', (_name: string, first: string, firstPayload: unknown, second: string, secondPayload: unknown) => {
    const w: World = world();
    connectedThenLost(w);
    w.wait(AGENT_PILL_DELAY_MS);
    w.emit(first, firstPayload);
    w.wait(AGENT_CONNECTED_PILL_MS / 2);
    w.emit(second, secondPayload);
    expect(w.shown()).toBe('connected');
    w.wait(AGENT_CONNECTED_PILL_MS / 2);
    expect(w.shown()).toBe('none');
  });

  it('says Connected when the agent answers after the dialog took over', () => {
    const w: World = world();
    connectedThenLost(w);
    w.wait(AGENT_GRACE_MS);
    w.emit('connection-failure', { error: 'still down' });
    expect(w.shown()).toBe('escalated');
    w.emit('on-ws-connection-success');
    expect(w.shown()).toBe('connected');
  });

  it('holds the dialog back only within the grace', () => {
    expect(isWithinGrace({ kind: 'quiet', updating: false })).toBe(true);
    expect(isWithinGrace({ kind: 'pill', updating: true })).toBe(true);
    for (const kind of ['none', 'escalated', 'connected'] as const) expect(isWithinGrace({ kind })).toBe(false);
  });

  it('starts over for the next loss', () => {
    const w: World = world();
    connectedThenLost(w);
    w.wait(AGENT_GRACE_MS);
    w.emit('on-ws-connection-success');
    w.emit('websocket-disconnected');
    expect(w.shown()).toBe('quiet');
  });

  it('calls a first connection that failed no restart: the dialog may open at once', () => {
    const w: World = world();
    w.emit('agent-socket-state', { up: false });
    expect(w.shown()).toBe('escalated');
    w.emit('connection-failure', { error: 'nothing there' });
    expect(w.shown()).toBe('escalated');
  });
});
