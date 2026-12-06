/**
 * The guide's slide show: one decision per page, the pages a task has following from the answers,
 * Back to the page before, a progress count that moves with the path, and each task ending.
 */
import { describe, expect, it } from 'vitest';
import { answer, back, current, pagesFor, progress, start, type GuideAnswer, type GuideState, type GuideTask, type GuideWorld, type PageId } from '../guide/guide-flow';

const SHARED: GuideWorld = { shared: true };
const MINE: GuideWorld = { shared: false };

/** Answers each page in turn; returns the pages seen and whether the task ended. */
function walk(task: GuideTask, world: GuideWorld, replies: GuideAnswer[]): { seen: PageId[]; done: boolean; state: GuideState } {
  let state: GuideState = start(task, world);
  const seen: PageId[] = [current(state)];
  for (const reply of replies) {
    const r: { state: GuideState; done: boolean } = answer(state, reply, world);
    state = r.state;
    if (r.done) return { seen, done: true, state };
    seen.push(current(state));
  }
  return { seen, done: false, state };
}

describe('each task, page by page', () => {
  it('adds an event today in the morning with five decisions, and asks the day only when it was to be picked', () => {
    expect(walk('add', SHARED, ['Dentist', 'today', 'morning', '60', 'everyone', 'add'])).toMatchObject({
      seen: ['add.title', 'add.day', 'add.time', 'add.length', 'add.who', 'add.confirm'], done: true,
    });
    expect(walk('add', SHARED, ['Dentist', 'pick', '2024-07-20', 'all_day', 'me', 'add']).seen).toEqual(['add.title', 'add.day', 'add.date', 'add.time', 'add.who', 'add.confirm']);
    expect(walk('add', SHARED, ['Call', 'today', 'pick', '13:30', '30', 'me']).seen).toContain('add.clock');
  });

  it('never asks who should see it on the member\'s own calendar', () => {
    expect(walk('add', MINE, ['Gym', 'tomorrow', 'evening', '60', 'add'])).toMatchObject({ seen: ['add.title', 'add.day', 'add.time', 'add.length', 'add.confirm'], done: true });
  });

  it('finds a time, sees a week, imports, and changes the calendar shown, each to the end', () => {
    expect(walk('find', SHARED, [['bob'], '30', 'this', '600', 'add']).done).toBe(true);
    expect(walk('week', SHARED, ['next'])).toMatchObject({ seen: ['week.which'], done: true });
    expect(walk('import', SHARED, ['file', 'picked'])).toMatchObject({ seen: ['import.where', 'import.file'], done: true });
    expect(walk('import', SHARED, ['app', 'ready', 'picked']).seen).toEqual(['import.where', 'import.app', 'import.file']);
    expect(walk('which', SHARED, ['context'])).toMatchObject({ seen: ['which.mode'], done: true });
    expect(walk('which', SHARED, ['some', ['mine']])).toMatchObject({ seen: ['which.mode', 'which.sources'], done: true });
  });
});

describe('moving through it', () => {
  it('Back returns to the page before, and leaves the guide from the first page', () => {
    const { state } = walk('add', SHARED, ['Dentist', 'pick']);
    expect(current(state)).toBe('add.date');
    const before: GuideState | null = back(state);
    expect(before !== null && current(before)).toBe('add.day');
    expect(back(start('add', SHARED))).toBeNull();
  });

  it('choosing again after Back forgets what followed, and the path changes with it', () => {
    const { state } = walk('add', SHARED, ['Dentist', 'pick', '2024-07-20']);
    const onDay: GuideState = back(back(state) as GuideState) as GuideState;
    expect(current(onDay)).toBe('add.day');
    const today: GuideState = answer(onDay, 'today', SHARED).state;
    expect(current(today)).toBe('add.time');
    expect(today.answers['add.date']).toBeUndefined();
    expect(pagesFor('add', today.answers, SHARED)).not.toContain('add.date');
  });

  it('counts the pages of the path as it is now', () => {
    const first: GuideState = start('add', SHARED);
    expect(progress(first, SHARED)).toEqual({ step: 1, of: 6 });
    const picked: GuideState = walk('add', SHARED, ['Dentist', 'pick']).state;
    expect(progress(picked, SHARED)).toEqual({ step: 3, of: 7 });
    expect(progress(walk('add', SHARED, ['Dentist', 'today', 'all_day']).state, SHARED)).toEqual({ step: 4, of: 5 });
  });
});
