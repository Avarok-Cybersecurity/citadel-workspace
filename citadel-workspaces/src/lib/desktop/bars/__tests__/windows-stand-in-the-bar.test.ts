/** How windows, apps, tasks and desktops stand in a start bar: the state every bar is handed. Plain values, nothing mocked. */
import { describe, expect, it } from 'vitest';
import { barDesks, barWindows, byApp, byTask, stackWords, standingOf, windowWords, type BarWindow, type WindowIn, type TaskRun } from '../bar-state';

const win = (id: number, app: string, over: Partial<WindowIn> = {}): WindowIn => ({ id, app, name: `${app} ${id}`, appName: app, minimised: false, asking: false, task: null, ...over });

describe('how a window stands', () => {
  it('is in front only while it has the keyboard and is not put away', () => {
    expect(standingOf(win(1, 'note'), 1)).toBe('front');
    expect(standingOf(win(1, 'note', { minimised: true }), 1)).toBe('minimised');
    expect(standingOf(win(1, 'note'), 2)).toBe('open');
  });
  it('asks for the person over being put away, but not over being in front', () => {
    expect(standingOf(win(1, 'note', { asking: true, minimised: true }), null)).toBe('asking');
    expect(standingOf(win(1, 'note', { asking: true }), 1)).toBe('front');
  });
  it('keeps the order windows were opened in, whichever is in front', () => {
    expect(barWindows([win(3, 'c'), win(1, 'a'), win(2, 'b')], 3).map((w: BarWindow): number => w.id)).toEqual([1, 2, 3]);
  });
  it('says its name, its app and how it stands, and the app once where the two are the same', () => {
    const [named, bare]: BarWindow[] = barWindows([win(1, 'Notepad', { name: 'Shopping' }), win(2, 'Files', { name: 'Files', minimised: true })], 1);
    expect(windowWords(named)).toBe('Shopping, Notepad, in front');
    expect(windowWords(bare)).toBe('Files, minimised');
  });
});

describe('the windows of one app', () => {
  const windows: BarWindow[] = barWindows([win(1, 'note'), win(2, 'kan'), win(3, 'note', { asking: true }), win(4, 'cal', { minimised: true }), win(5, 'cal', { minimised: true })], 1);
  it('stand together where the first of them stands', () => {
    expect(byApp(windows).map((s) => [s.app, s.windows.map((w: BarWindow): number => w.id)])).toEqual([['note', [1, 3]], ['kan', [2]], ['cal', [4, 5]]]);
  });
  it('are in front if one is, asking if one is, and put away only if all are', () => {
    expect(byApp(windows).map((s) => s.standing)).toEqual(['front', 'open', 'minimised']);
    expect(byApp(barWindows([win(1, 'note'), win(3, 'note', { asking: true })], null))[0].standing).toBe('asking');
  });
  it('say how many they are and which is in front', () => {
    expect(stackWords(byApp(windows)[0])).toBe('note, 2 windows, note 1 in front');
  });
});

describe('the windows of one task', () => {
  const tasks: { id: number; name: string }[] = [{ id: 1, name: 'Incident 214' }, { id: 2, name: 'Empty' }];
  it('come after the windows in none, each task as it was made, and a task with no window is left out', () => {
    const runs: TaskRun[] = byTask(barWindows([win(1, 'a', { task: 1 }), win(2, 'b'), win(3, 'c', { task: 1 })], null), tasks);
    expect(runs.map((r) => [r.task?.name ?? null, r.windows.map((w: BarWindow): number => w.id)])).toEqual([[null, [2]], ['Incident 214', [1, 3]]]);
  });
  it('a window whose task is gone stands with the ones in none, never nowhere', () => {
    expect(byTask(barWindows([win(1, 'a', { task: 9 })], null), tasks)).toHaveLength(1);
  });
});

describe('the desktops', () => {
  const desks: { id: string; name: string }[] = [{ id: 'a', name: 'Incident desk' }, { id: 'b', name: 'Hiring' }];
  it('are numbered by their place, and one is the current one', () => {
    expect(barDesks(desks, 'b', false).map((d) => [d.number, d.current, d.words])).toEqual([[1, false, 'Incident desk, desktop 1 of 2'], [2, true, 'Hiring, desktop 2 of 2']]);
  });
  it('none is current while the person looks at the organisation', () => {
    expect(barDesks(desks, 'b', true).some((d) => d.current)).toBe(false);
  });
});
