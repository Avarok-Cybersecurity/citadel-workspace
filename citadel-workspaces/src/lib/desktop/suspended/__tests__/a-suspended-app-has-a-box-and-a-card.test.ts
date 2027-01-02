/** Which boxes stand on a desktop, how many, and what each card says and offers. */
import { describe, expect, it } from 'vitest';
import { timeOfDay } from '../../time-of-day';
import { boxesOn, cardOf, copyOf, readEntry, sharedOut, type SuspendedEntry, type Windows } from '../suspended';

const entry = (over: Partial<SuspendedEntry> = {}): SuspendedEntry => ({
  id: 'e1', place: { desk: 'd1', id: 1 }, appId: 'a', appName: 'Notepad', appVersion: '1', file: null, title: 'Untitled', tooltip: '', kept: { version: 1, bytes: new Uint8Array([104, 105]) },
  at: Date.UTC(2027, 0, 1, 9, 12), rect: { x: 0, y: 0, w: 1, h: 1 }, mode: 'normal', trouble: null, ...over,
});
const on: Windows = { current: 'd1', desks: ['d1', 'd2'], open: new Set(['d1#1']) };
const ids = (entries: SuspendedEntry[], running: string[] = [], here: [string, string][] = [], w: Windows = on): string[] => boxesOn({ entries, running: new Set(running), here: new Map(here) }, w).map((e) => e.id);

describe('a box', () => {
  it('stands for what is left of a window that is gone, newest first', () => {
    expect(ids([entry({ id: 'old', place: { desk: 'd1', id: 2 }, at: 1 }), entry({ id: 'new', place: { desk: 'd1', id: 3 }, at: 2 })])).toEqual(['new', 'old']);
  });
  it('is not there for a window that is open, one that runs, or another desktop’s', () => {
    expect(ids([entry()])).toEqual([]);
    expect(ids([entry({ place: { desk: 'd1', id: 2 } })], ['e1'])).toEqual([]);
    expect(ids([entry({ place: { desk: 'd2', id: 2 } })])).toEqual([]);
  });
  it('is there for a second one of the same window, for what the app cannot read, and for a desktop that is gone', () => {
    expect(ids([entry()], ['e2'], [['d1#1', 'e2']])).toEqual(['e1']);
    expect(ids([entry({ trouble: 'unreadable' })])).toEqual(['e1']);
    expect(ids([entry({ place: { desk: 'd9', id: 1 } })])).toEqual(['e1']);
  });
  it('shares the room: the last place lists the rest', () => {
    expect(sharedOut([1, 2, 3], 3)).toEqual({ shown: [1, 2, 3], rest: [] });
    expect(sharedOut([1, 2, 3, 4], 3)).toEqual({ shown: [1, 2], rest: [3, 4] });
  });
});

describe('its card', () => {
  const here: { versions: string[] } = { versions: ['1'] };
  it('writes the time as the clock does', () => { expect(cardOf(entry({ trouble: 'late' }), here).said).toContain(`at ${timeOfDay(entry().at)}.`); });
  it('says nothing of its own when all went well', () => { expect(cardOf(entry({}), here)).toEqual({ said: null, can: 'resume' }); });
  it.each([['late', 'did not answer in time. Kept as it was at'], ['failed', 'reported an error'], ['crashed', 'stopped by itself. Kept as it was at']] as const)('says what happened: %s', (trouble, said) => {
    expect(cardOf(entry({ trouble }), here)).toMatchObject({ said: expect.stringContaining(said) as string, can: 'resume' });
  });
  it('offers a copy of what the app cannot read, and the app again where it is gone', () => {
    expect(cardOf(entry({ trouble: 'unreadable' }), here).can).toBe('save');
    expect(cardOf(entry(), { versions: [] })).toEqual({ said: 'Notepad is no longer installed here.', can: 'install' });
    expect(cardOf(entry(), { versions: ['2'] })).toMatchObject({ said: expect.stringContaining('updated while suspended') as string, can: 'resume' });
    expect(cardOf(entry(), null).can).toBe('resume');
  });
});

describe('a copy of it', () => {
  const text = (b: Uint8Array): string => new TextDecoder().decode(b);
  it('is the person’s text, without what the app put behind it', () => {
    const copy: ReturnType<typeof copyOf> = copyOf(entry({ title: 'a/b', kept: { version: 2, bytes: new TextEncoder().encode('milk\0r7') } }));
    expect([copy?.name, copy === null ? null : text(copy.bytes)]).toEqual(['a-b.txt', 'milk']);
    expect(copyOf(entry({ kept: { version: 1, bytes: new Uint8Array([0xff, 0xfe]) } }))?.name).toBe('Untitled.bin');
    expect(copyOf(entry({ kept: null }))).toBeNull();
  });
});

it('reads back only what it wrote', () => {
  expect(readEntry(entry())).not.toBeNull();
  expect(readEntry({ ...entry(), kept: null })).toMatchObject({ kept: null });
  for (const bad of [null, 3, { ...entry(), kept: undefined }, { ...entry(), place: null }, { ...entry(), trouble: 'odd' }, { ...entry(), at: NaN }, { ...entry(), kept: { version: 1, bytes: 'x' } }]) expect(readEntry(bad)).toBeNull();
});
