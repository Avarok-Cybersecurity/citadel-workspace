/** What is done with each answer a closing app can give, a missing one among them. The instance is stood in for: only its answer matters here (host/__tests__/an-app-is-asked-before-its-window-closes.test.ts has the real one). */
import { beforeEach, describe, expect, it } from 'vitest';
import { AppWindow } from '@/lib/desktop/app-window/app-window';
import { Browser, windowAt } from '@/lib/desktop/suspended/__tests__/suspended-rig';
import type { SuspendedApps } from '@/lib/desktop/suspended/suspended-apps';
import { KEPT_MAX_BYTES } from '../../sdk/generated/AbiLimits';
import { buildModule } from '../../host/__tests__/wasm-builder';
import { appModuleSpec } from '../../host/__tests__/app-fixtures';
import type { AppInstance } from '../../host/instance';
import type { StopRead } from '../../host/instance-stop';
import type { CloseReason } from '../../sdk/generated/CloseReason';
import { WindowSeat } from '../window-seat';

const MODULE: WebAssembly.Module = new WebAssembly.Module(new Uint8Array(buildModule(appModuleSpec({ stop: [0x41, 0] }))));
const answering = (read: StopRead): AppInstance => ({ askStop: async (): Promise<StopRead> => read } as Pick<AppInstance, 'askStop'> as AppInstance);
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

let browser: Browser;
let apps: SuspendedApps;
let said: string[];
let reports: string[];
beforeEach((): void => { browser = new Browser(); apps = browser.tab(7n); said = []; reports = []; });

async function seated(checkpoint: string | null): Promise<WindowSeat> {
  const window: AppWindow = new AppWindow({ suspended: apps, close: (): void => undefined, another: (): void => undefined, say: (t: string): void => { said.push(t); } }, windowAt(1));
  const seat: WindowSeat = new WindowSeat(window, { id: 'a', name: 'Notepad' }, { nowMs: (): number => 0, report: (what: string): void => { reports.push(what); } });
  await seat.take('1', MODULE);
  if (checkpoint !== null) expect(await seat.ui.KeepState({ kept: { version: 1, bytes: bytes(checkpoint) } })).toEqual({ ok: null });
  return seat;
}
const left = (): [string, string | null][] => apps.snapshot().entries.map((e): [string, string | null] => [new TextDecoder().decode(e.kept?.bytes), e.trouble]);
const ends = async (seat: WindowSeat, read: StopRead): Promise<CloseReason> => seat.stop(answering(read), 'unmount');

describe('an app that is closed', () => {
  it.each([['late', 'late'], ['crashed', 'crashed']] as const)('keeps what it kept last when it was %s, and its card says so', async (kind, trouble) => {
    expect(await ends(await seated('as it was'), { kind })).toBe('suspended');
    expect([left(), said]).toEqual([[['as it was', trouble]], []]);
  });
  it('says that nothing is left where it had kept nothing', async () => {
    await ends(await seated(null), { kind: 'late' });
    expect([left(), said]).toEqual([[], ['Notepad did not answer in time when its window closed, and had kept nothing.']]);
  });
  it('with an error keeps what it hands over all the same, or what it kept last', async () => {
    await ends(await seated('before'), { kind: 'left', failed: 'no', tooltip: '', kept: { version: 1, bytes: bytes('now') } });
    expect(left()).toEqual([['now', 'failed']]);
    await ends(await seated(null), { kind: 'left', failed: 'no', tooltip: '', kept: null });
    expect(left().every(([, trouble]): boolean => trouble === 'failed')).toBe(true);
  });
  it('with more than is taken falls back to what it kept last', async () => {
    await ends(await seated('before'), { kind: 'left', failed: null, tooltip: '', kept: { version: 1, bytes: new Uint8Array(KEPT_MAX_BYTES + 1) } });
    expect(left()).toEqual([['before', 'failed']]);
  });
  it('on a device that has no room is closed, with what was kept before', async () => {
    const seat: WindowSeat = await seated('before');
    browser.refuses = true;
    expect(await ends(seat, { kind: 'left', failed: null, tooltip: '', kept: { version: 1, bytes: bytes('now') } })).toBe('suspended');
    expect(left().map(([text]): string => text)).toEqual(['before']);
    expect(reports.length).toBeGreaterThan(0);
  });
  it('clean leaves nothing, and one that was never started is not asked', async () => {
    const seat: WindowSeat = await seated('before');
    expect(await ends(seat, { kind: 'clean' })).toBe('unmount');
    expect(left()).toEqual([]);
    expect(await seat.stop(null, 'unmount')).toBe('unmount');
  });
});

describe('an app that is suspended', () => {
  it('with nothing unsaved is there to come back to, and starts from its beginning', async () => {
    const seat: WindowSeat = await seated(null);
    expect(seat.window.snapshot().suspends).toBe(true);
    seat.window.suspend();
    expect(await ends(seat, { kind: 'clean' })).toBe('suspended');
    seat.end();
    expect(apps.snapshot().entries.map((e) => [e.title, e.kept])).toEqual([['Untitled', null]]);
    const again: WindowSeat = new WindowSeat(new AppWindow(seat.window.door, windowAt(1)), { id: 'a', name: 'Notepad' }, { nowMs: (): number => 0, report: (): void => undefined });
    expect(await again.take('1', MODULE)).toEqual({ kind: 'start', suspension: null });
    expect(left()).toEqual([]);
  });
  it('with something unsaved keeps that, as any closed one does', async () => {
    const seat: WindowSeat = await seated(null);
    seat.window.suspend();
    await ends(seat, { kind: 'left', failed: null, tooltip: '', kept: { version: 1, bytes: bytes('now') } });
    expect(left()).toEqual([['now', null]]);
  });
  it('is not offered where the app is not asked before it stops', async () => {
    let closed: number = 0;
    const window: AppWindow = new AppWindow({ suspended: apps, close: (): void => { closed += 1; }, another: (): void => undefined, say: (): void => undefined }, windowAt(2));
    await new WindowSeat(window, { id: 'b', name: 'Plain' }, { nowMs: (): number => 0, report: (): void => undefined }).take('1', new WebAssembly.Module(new Uint8Array(buildModule(appModuleSpec({})))));
    window.suspend();
    expect([window.snapshot().suspends, closed]).toEqual([false, 0]);
  });
});

describe('what an app keeps', () => {
  it('is refused over the limit, and when it cannot be written', async () => {
    const seat: WindowSeat = await seated(null);
    expect(await seat.ui.KeepState({ kept: { version: 1, bytes: new Uint8Array(KEPT_MAX_BYTES + 1) } })).toEqual({ refused: { limit: 'kept' } });
    browser.refuses = true;
    expect(await seat.ui.KeepState({ kept: { version: 1, bytes: bytes('x') } })).toMatchObject({ refused: { policy: expect.any(String) as string } });
  });
  it('has menus at most ten times a second', async () => {
    const seat: WindowSeat = await seated(null);
    const answers: unknown[] = await Promise.all(Array.from({ length: 12 }, () => seat.ui.SetMenus({ title: null, menus: [] })));
    expect(answers.filter((a): boolean => JSON.stringify(a).includes('refused'))).toHaveLength(2);
  });
});
