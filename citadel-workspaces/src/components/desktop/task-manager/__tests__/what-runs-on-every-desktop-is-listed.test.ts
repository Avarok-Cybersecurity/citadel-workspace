/** What the Task Manager is told of the desktops: the real desks, windows and cards; only what a browser window would do is counted instead of done. */
import { describe, expect, it } from 'vitest';
import { AppWindows, type AppWindow } from '@/lib/desktop/app-window/app-window';
import { fileKey } from '@/lib/desktop/desk-files';
import { desksReducer, type Desks, type DesksAction } from '@/lib/desktop/desks';
import { EMPTY_STRIP, type StripDesk } from '@/lib/desktop/strip';
import type { DeskAction, DeskWindow, WindowApp } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { taskDeskOf, type RunningApp, type TaskDesk } from '../task-desk';

const on = (desk: string, action: DeskAction): DesksAction => ({ kind: 'on', desk, action, at: 1 });
const app = (appId: string, file?: string): DeskAction => ({ kind: 'open', app: file === undefined ? { kind: 'app', appId } : { kind: 'app', appId, file }, reuse: false });
const STEPS: readonly DesksAction[] = [
  { kind: 'opened-from', page: { id: 'ops', name: 'Operations' } }, on('ops', { kind: 'open', app: { kind: 'files' }, reuse: true }), on('ops', { kind: 'open', app: { kind: 'task-manager' }, reuse: true }),
  on('ops', app('notes', '/Operations/List.txt')), { kind: 'remember', desk: 'ops', change: { home: '/Operations' } }, on('ops', { kind: 'card', key: fileKey('Alarm.clock'), appId: 'clock' }),
  { kind: 'enter', place: { id: 'room', name: 'Room' } }, on('room', app('board')), { kind: 'go', to: 'ops' },
];
const DESKS: Desks = STEPS.reduce((s: Desks, a: DesksAction): Desks => desksReducer(s, a, { w: 1200, h: 700 }), { strip: EMPTY_STRIP, on: new Map(), keys: new Map() });

function tasks(drawn: readonly string[]): { readonly desk: TaskDesk; readonly did: string[] } {
  const did: string[] = [];
  const windows: AppWindows = new AppWindows({ suspended: null, close: (): void => undefined, another: (): void => undefined, say: (): void => undefined }, (): number => 50);
  const of = (win: DeskWindow, desk: string): AppWindow => windows.of(`${desk}#${win.id}`, { place: { desk, id: win.id }, title: '', rect: win.rect, mode: win.mode, file: null });
  const entryFor = (a: WindowApp): DeskEntry => ({ app: a, name: a.kind === 'app' ? a.appId : a.kind, icon: null });
  const none = (): void => undefined;
  const entryOf = (win: DeskWindow): DeskEntry => ({ ...entryFor(win.app), name: win.app.kind === 'app' && win.app.file !== undefined ? 'List.txt' : entryFor(win.app).name });
  const desk: TaskDesk = taskDeskOf({
    account: 7n, desks: DESKS, drawn: new Set(drawn), current: 'ops', nameOf: (d: StripDesk): string => d.name, entryFor,
    windows: { of, entryOf, suspended: { boxes: [], back: null, resume: none, drop: none, save: none, install: none }, everywhere: () => [], openedAt: (win, d) => { of(win, d); return windows.openedAt(`${d}#${win.id}`); } },
    dispatchOn: (d: string, a: DeskAction): void => { did.push(`${d} ${a.kind}`); }, goTo: (d: string): void => { did.push(`go ${d}`); },
  });
  return { desk, did };
}

describe('what runs', () => {
  it('is every app in a window or a card of a desktop that is drawn, and none of the desktop’s own windows', () => {
    const { desk } = tasks(['ops', 'room']);
    expect(desk.place).toBe('Operations');
    expect(desk.running.map((r: RunningApp) => [r.app, r.open, r.elsewhere, r.file, r.openedAt])).toEqual([
      ['notes', 'List.txt', null, '/Operations/List.txt', 50], ['board', '', 'Room', null, 50], ['clock', 'Alarm.clock, widget', null, '/Operations/Alarm.clock', null],
    ]);
    expect(tasks(['ops']).desk.running.map((r: RunningApp) => r.app)).toEqual(['notes', 'clock']);
  });
  it('is shown and closed where it is', () => {
    const { desk, did } = tasks(['ops', 'room']);
    for (const r of desk.running) { r.show(); r.close(); }
    expect(did).toEqual(['ops focus', 'ops close', 'go room', 'room focus', 'room close', 'ops uncard']);
  });
});
