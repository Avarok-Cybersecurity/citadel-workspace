/**
 * "What would you like to do?": the Calendar's guide as a slide show, one decision per page. Which
 * pages a task has depends on what was chosen before (a day picked from a calendar needs a page
 * to pick it on; an all-day event has no length; the member's own calendar has nobody to share
 * with), so the pages are derived from the answers every time, never stored. Back returns to the
 * page before, and answering a page again forgets what was chosen after it. Pure: the screens
 * say each page in words, this says only which page comes next.
 */

export type GuideTask = 'add' | 'find' | 'week' | 'import' | 'which';

export type PageId =
  | 'add.title' | 'add.day' | 'add.date' | 'add.time' | 'add.clock' | 'add.length' | 'add.who' | 'add.confirm'
  | 'find.people' | 'find.length' | 'find.days' | 'find.slot' | 'find.confirm'
  | 'week.which'
  | 'import.where' | 'import.app' | 'import.file'
  | 'which.mode' | 'which.sources';

/** A page's answer: one choice, some text, or several choices. */
export type GuideAnswer = string | readonly string[];
/** What was chosen so far, by page; a page not yet answered is absent. */
export type Answers = { readonly [P in PageId]?: GuideAnswer };

export interface GuideWorld {
  /** Whether there is anyone to share with here: false on the member's own calendar. */
  readonly shared: boolean;
}

export interface GuideState {
  readonly task: GuideTask;
  readonly answers: Answers;
  /** The pages shown so far, the current one last. */
  readonly trail: readonly PageId[];
}

const one = (a: GuideAnswer | undefined): string | null => (typeof a === 'string' ? a : null);

/** Every page `task` has, given what has been answered so far. */
export function pagesFor(task: GuideTask, answers: Answers, world: GuideWorld): PageId[] {
  switch (task) {
    case 'add': {
      const pages: PageId[] = ['add.title', 'add.day'];
      if (one(answers['add.day']) === 'pick') pages.push('add.date');
      pages.push('add.time');
      const time: string | null = one(answers['add.time']);
      if (time === 'pick') pages.push('add.clock');
      if (time !== 'all_day') pages.push('add.length');
      if (world.shared) pages.push('add.who');
      return [...pages, 'add.confirm'];
    }
    case 'find': return ['find.people', 'find.length', 'find.days', 'find.slot', 'find.confirm'];
    case 'week': return ['week.which'];
    case 'import': return one(answers['import.where']) === 'app' ? ['import.where', 'import.app', 'import.file'] : ['import.where', 'import.file'];
    case 'which': return one(answers['which.mode']) === 'some' ? ['which.mode', 'which.sources'] : ['which.mode'];
  }
}

export function start(task: GuideTask, world: GuideWorld): GuideState {
  return { task, answers: {}, trail: [pagesFor(task, {}, world)[0] as PageId] };
}

export const current = (state: GuideState): PageId => state.trail[state.trail.length - 1] as PageId;

/** Where the slide show is: page `step` of `of`, counted from 1. */
export function progress(state: GuideState, world: GuideWorld): { step: number; of: number } {
  const pages: PageId[] = pagesFor(state.task, state.answers, world);
  return { step: pages.indexOf(current(state)) + 1, of: pages.length };
}

/**
 * Answers the current page and moves on: the next page, or `done` when this was the last. What was
 * answered after this page before (the member came Back and chose again) is forgotten.
 */
export function answer(state: GuideState, value: GuideAnswer, world: GuideWorld): { state: GuideState; done: boolean } {
  const page: PageId = current(state);
  const kept: { [P in PageId]?: GuideAnswer } = {};
  for (const p of pagesFor(state.task, state.answers, world)) {
    if (p === page) break;
    if (state.answers[p] !== undefined) kept[p] = state.answers[p];
  }
  kept[page] = value;
  const pages: PageId[] = pagesFor(state.task, kept, world);
  const next: PageId | undefined = pages[pages.indexOf(page) + 1];
  if (next === undefined) return { state: { ...state, answers: kept }, done: true };
  return { state: { ...state, answers: kept, trail: [...state.trail, next] }, done: false };
}

/** The page before, or null on the first page (Back then leaves the guide). */
export function back(state: GuideState): GuideState | null {
  return state.trail.length <= 1 ? null : { ...state, trail: state.trail.slice(0, -1) };
}
