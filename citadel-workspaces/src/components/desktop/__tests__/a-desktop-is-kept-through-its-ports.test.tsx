/**
 * A desktop's state, live, over ports a test owns: what is kept, and a clock that moves when the
 * test moves it. Nothing here touches a browser's storage or its timers, which is the point of
 * the ports (desk-ports.ts).
 */
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DeskMemory } from '@/lib/desktop/desk-memory';
import type { DeskPort } from '@/lib/desktop/desk-store';
import type { WindowApp } from '@/lib/desktop/window-types';
import type { ClockPort } from '../desk-ports';
import { SAVE_AFTER_MS, useDesk, type Desk } from '../use-desk';

interface Kept { port: DeskPort; saved: DeskMemory[] }
function keeping(first: DeskMemory | null, key: string = 'a:n1'): Kept {
  const saved: DeskMemory[] = [];
  return { saved, port: { key, load: (): Promise<DeskMemory | null> => Promise.resolve(first), save: (memory: DeskMemory): Promise<void> => { saved.push(memory); return Promise.resolve(); } } };
}

interface Clock { port: ClockPort; pass: (ms: number) => void }
function clockAt(start: number): Clock {
  let at: number = start;
  let timers: { due: number; run: () => void }[] = [];
  return {
    port: {
      now: (): number => at,
      after: (ms: number, run: () => void): (() => void) => { const timer: { due: number; run: () => void } = { due: at + ms, run }; timers.push(timer); return (): void => { timers = timers.filter((t: { due: number }): boolean => t !== timer); }; },
      every: (): (() => void) => (): void => undefined,
    },
    pass: (ms: number): void => { at += ms; const due: { run: () => void }[] = timers.filter((t: { due: number }): boolean => t.due <= at); timers = timers.filter((t: { due: number }): boolean => t.due > at); due.forEach((t: { run: () => void }): void => t.run()); },
  };
}

const apps = (desk: Desk): WindowApp['kind'][] => desk.memory.desk.windows.map((w: { app: WindowApp }): WindowApp['kind'] => w.app.kind);
async function shown(kept: Kept, clock: Clock): Promise<RenderHookResult<Desk, unknown>> {
  const hook: RenderHookResult<Desk, unknown> = renderHook((): Desk => useDesk(kept.port, clock.port));
  await act(async (): Promise<void> => { await Promise.resolve(); });
  act((): void => hook.result.current.setArea({ w: 1200, h: 700 }));
  return hook;
}

describe('a desktop, live', () => {
  it('opens on the launcher the first time a space is seen', async () => {
    const hook: RenderHookResult<Desk, unknown> = await shown(keeping(null), clockAt(1_000));
    expect(apps(hook.result.current)).toEqual(['launcher']);
  });

  it('comes back as it was left, with no launcher added', async () => {
    const first: Kept = keeping(null);
    const clock: Clock = clockAt(1_000);
    const hook: RenderHookResult<Desk, unknown> = await shown(first, clock);
    act((): void => hook.result.current.dispatch({ kind: 'open', app: { kind: 'files' }, reuse: true }));
    act((): void => hook.result.current.dispatch({ kind: 'close', id: 1 }));
    act((): void => clock.pass(SAVE_AFTER_MS));
    const again: RenderHookResult<Desk, unknown> = await shown(keeping(first.saved[first.saved.length - 1]), clockAt(9_000));
    expect(apps(again.result.current)).toEqual(['files']);
  });

  it('is written once, a moment after the last change, with when each thing was opened', async () => {
    const kept: Kept = keeping(null);
    const clock: Clock = clockAt(1_000);
    const hook: RenderHookResult<Desk, unknown> = await shown(kept, clock);
    act((): void => hook.result.current.dispatch({ kind: 'open', app: { kind: 'app', appId: 'com.acme.kanban' }, reuse: true }));
    act((): void => clock.pass(SAVE_AFTER_MS - 1));
    act((): void => hook.result.current.dispatch({ kind: 'move', id: 2, x: 300, y: 200 }));
    act((): void => clock.pass(SAVE_AFTER_MS - 1));
    expect(kept.saved).toEqual([]);
    act((): void => clock.pass(1));
    expect(kept.saved).toHaveLength(1);
    expect(kept.saved[0].recents).toEqual([{ app: { kind: 'app', appId: 'com.acme.kanban' }, at: 1_000 }]);
    expect(kept.saved[0].desk.windows.find((w: { id: number }): boolean => w.id === 2)?.rect).toMatchObject({ x: 300, y: 200 });
  });

  it('is written at once when it goes away with a change not yet kept', async () => {
    const kept: Kept = keeping(null);
    const hook: RenderHookResult<Desk, unknown> = await shown(kept, clockAt(1_000));
    act((): void => hook.result.current.dispatch({ kind: 'open', app: { kind: 'files' }, reuse: true }));
    hook.unmount();
    expect(kept.saved).toHaveLength(1);
    expect(kept.saved[0].desk.windows).toHaveLength(2);
  });

  it('writes nothing for a desktop that was only read', async () => {
    const first: Kept = keeping(null);
    const clock: Clock = clockAt(1_000);
    const hook: RenderHookResult<Desk, unknown> = await shown(first, clock);
    act((): void => clock.pass(SAVE_AFTER_MS));
    const again: Kept = keeping(first.saved[0]);
    const later: Clock = clockAt(5_000);
    const reread: RenderHookResult<Desk, unknown> = await shown(again, later);
    act((): void => later.pass(SAVE_AFTER_MS * 4));
    reread.unmount();
    hook.unmount();
    expect(again.saved).toEqual([]);
  });

  it('keeps each space its own when the page goes from one to another', async () => {
    const one: Kept = keeping(null, 'a:n1');
    const two: Kept = keeping(null, 'a:n2');
    const clock: Clock = clockAt(1_000);
    const hook: RenderHookResult<Desk, { port: DeskPort | null }> = renderHook(({ port }: { port: DeskPort | null }): Desk => useDesk(port, clock.port), { initialProps: { port: one.port as DeskPort | null } });
    await act(async (): Promise<void> => { await Promise.resolve(); });
    act((): void => hook.result.current.setArea({ w: 1200, h: 700 }));
    act((): void => hook.result.current.dispatch({ kind: 'open', app: { kind: 'files' }, reuse: true }));
    // Gone before the moment is up: the change belongs to the space it was made in.
    hook.rerender({ port: two.port });
    expect(apps(hook.result.current)).not.toContain('files');
    await act(async (): Promise<void> => { await Promise.resolve(); });
    act((): void => clock.pass(SAVE_AFTER_MS));
    expect(one.saved.map((m: DeskMemory): number => m.desk.windows.length)).toEqual([2]);
    expect(apps(hook.result.current)).toEqual(['launcher']);
    expect(two.saved.flatMap((m: DeskMemory): string[] => m.desk.windows.map((w: { app: WindowApp }): string => w.app.kind))).toEqual(['launcher']);
  });

  it('never writes over what is kept while the account is still being found', async () => {
    const before: Kept = keeping(null);
    const clock: Clock = clockAt(1_000);
    const made: RenderHookResult<Desk, unknown> = await shown(before, clock);
    act((): void => made.result.current.dispatch({ kind: 'open', app: { kind: 'files' }, reuse: true }));
    made.unmount();
    const kept: Kept = keeping(before.saved[0]);
    const hook: RenderHookResult<Desk, { port: DeskPort | null }> = renderHook(({ port }: { port: DeskPort | null }): Desk => useDesk(port, clock.port), { initialProps: { port: null as DeskPort | null } });
    act((): void => hook.result.current.setArea({ w: 1200, h: 700 }));
    hook.rerender({ port: kept.port });
    await act(async (): Promise<void> => { await Promise.resolve(); });
    act((): void => clock.pass(SAVE_AFTER_MS));
    expect(apps(hook.result.current)).toEqual(['launcher', 'files']);
    expect(kept.saved).toEqual([]);
  });
});
