/**
 * A desktop's state, live, over ports a test owns: what is kept, and a clock that moves when the
 * test moves it. Nothing here touches a browser's storage or its timers, which is the point of
 * the ports (desk-ports.ts).
 */
import { act, renderHook, type RenderHookResult } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DeskMemory } from '@/lib/desktop/desk-memory';
import type { DesksChange, DesksPort } from '@/lib/desktop/desk-store';
import { EMPTY_STRIP } from '@/lib/desktop/strip';
import type { WindowApp } from '@/lib/desktop/window-types';
import type { ClockPort } from '../desk-ports';
import { SAVE_AFTER_MS, useDesks, type Desk as OneDesk, type DesksLive } from '../use-desks';

/** The desktop of the page, as this file's tests speak of it: the current one, and the room there is. */
interface Desk extends OneDesk { readonly setArea: DesksLive['setArea'] }
interface DeskPort { readonly page: string; readonly desks: DesksPort }
interface Kept { port: DeskPort; saved: DeskMemory[] }
function keeping(first: DeskMemory | null, key: string = 'a:n1'): Kept {
  const saved: DeskMemory[] = [];
  const page: string = key.slice(2);
  return { saved, port: { page, desks: {
    key: 'a',
    load: () => Promise.resolve({ strip: EMPTY_STRIP, on: new Map(first === null ? [] : [[page, first] as const]) }),
    save: ({ on }: DesksChange): Promise<void> => { saved.push(...on.values()); return Promise.resolve(); },
  } } };
}
function useDesk(port: DeskPort | null, clock: ClockPort): Desk {
  const page: string = port?.page ?? 'n1';
  const live: DesksLive = useDesks(port?.desks ?? null, { id: page, name: page }, clock);
  return { ...live.desk(live.desks.strip.current ?? page), setArea: live.setArea };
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
    const kept: Kept = keeping(null, 'a:n1');
    const changes: DesksChange[] = [];
    const desks: DesksPort = { ...kept.port.desks, save: (change: DesksChange): Promise<void> => { changes.push(change); return Promise.resolve(); } };
    const clock: Clock = clockAt(1_000);
    const hook: RenderHookResult<Desk, { page: string }> = renderHook(({ page }: { page: string }): Desk => useDesk({ page, desks }, clock.port), { initialProps: { page: 'n1' } });
    await act(async (): Promise<void> => { await Promise.resolve(); });
    act((): void => hook.result.current.setArea({ w: 1200, h: 700 }));
    act((): void => hook.result.current.dispatch({ kind: 'open', app: { kind: 'files' }, reuse: true }));
    hook.rerender({ page: 'n2' });
    expect(apps(hook.result.current)).toEqual(['launcher']);
    act((): void => clock.pass(SAVE_AFTER_MS));
    const kinds = (id: string): string[] | undefined => changes[changes.length - 1].on.get(id)?.desk.windows.map((w: { app: WindowApp }): string => w.app.kind);
    expect([kinds('n1'), kinds('n2')]).toEqual([['launcher', 'files'], ['launcher']]);
    expect(changes[changes.length - 1].strip.desks.map((d: { id: string }): string => d.id)).toEqual(['n1', 'n2']);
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
