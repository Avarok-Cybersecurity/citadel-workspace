/** The rule on a clock the test turns, over the events the socket layer emits. */
import { describe, it, expect } from 'vitest';
import { AGENT_RESTART_GRACE_MS, installAgentRestartNotice } from '../agent-restart';

interface World { emit: (event: string, payload?: unknown) => void; shown: () => boolean; pass: () => void }

function world(): World {
  const handlers: Map<string, (payload: unknown) => void> = new Map();
  let shown: boolean = false;
  let due: (() => void) | null = null;
  installAgentRestartNotice({
    on: (event: string, handler: (payload: unknown) => void): void => { handlers.set(event, handler); },
    after: (run: () => void, ms: number): (() => void) => {
      expect(ms).toBe(AGENT_RESTART_GRACE_MS);
      due = run;
      return (): void => { due = null; };
    },
    show: (restarting: boolean): void => { shown = restarting; },
  });
  return {
    emit: (event: string, payload?: unknown): void => { handlers.get(event)?.(payload); },
    shown: (): boolean => shown,
    pass: (): void => { const run: (() => void) | null = due; due = null; run?.(); },
  };
}

describe('an agent lost and back', () => {
  it.each<[string, unknown]>([
    ['connection-failure', { error: 'x' }], ['websocket-disconnected', undefined], ['agent-socket-state', { up: false }],
  ])('is quiet from %s on, until the connection is back', (event: string, payload: unknown) => {
    const w: World = world();
    w.emit('on-ws-connection-success');
    w.emit(event, payload);
    expect(w.shown()).toBe(true);
    w.emit('on-ws-connection-success');
    expect(w.shown()).toBe(false);
  });

  it('is quiet no longer than the grace, however often a retry fails', () => {
    const w: World = world();
    w.emit('on-ws-connection-success');
    w.emit('websocket-disconnected');
    w.pass();
    expect(w.shown()).toBe(false);
    w.emit('connection-failure', { error: 'still down' });
    expect(w.shown()).toBe(false);
  });

  it('is quiet again for the next loss', () => {
    const w: World = world();
    w.emit('on-ws-connection-success');
    w.emit('websocket-disconnected');
    w.pass();
    w.emit('on-ws-connection-success');
    w.emit('websocket-disconnected');
    expect(w.shown()).toBe(true);
  });

  it('does not call a first connection that failed a restart', () => {
    const w: World = world();
    w.emit('agent-socket-state', { up: false });
    w.emit('connection-failure', { error: 'nothing there' });
    expect(w.shown()).toBe(false);
  });
});
