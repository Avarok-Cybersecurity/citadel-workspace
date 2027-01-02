import { describe, expect, it } from 'vitest';
import { figureWords, is, NO_GPU, NONE, said, sumOf, UNMEASURED, WAITING } from '../figure';
import { rowsOf, suspendedRow, DESKTOP_ROW, type Running, type SuspendedOne, type TaskRow } from '../rows';
import { footOf, tilesOf, type World } from '../pages';
import { detailsOf } from '../details';
import { PAGES } from '../columns';

const MB: number = 1024 * 1024;
const RUNNING: Running = { key: 'a', app: 'Notepad', open: 'List', elsewhere: null, openedAt: 1000, suspends: true };
const LEFT: SuspendedOne = { id: 's', app: 'Clock', open: 'Timer', holds: 'Paused', at: 2000, kept: 4096, again: 'resume' };

describe('a figure', () => {
  it('is written in its unit, with the sign for an estimate', () => {
    expect(figureWords(is(96 * MB), 'bytes')).toBe('96.0 MB');
    expect(figureWords(is(212 * MB, 'about'), 'bytes')).toBe('≈ 212.0 MB');
    expect(figureWords(is(0.42, 'least'), 'percent')).toBe('≥ 0.4 %');
    expect(figureWords(is(272_000), 'time')).toBe('4:32');
    expect(figureWords(is(3_725_000), 'time')).toBe('1:02:05');
    expect(figureWords(is(0), 'rate')).toBe('0 B/s');
  });

  it('that nobody measures says so, and one on its way says that', () => {
    expect([UNMEASURED, WAITING, NONE, said('Freed')].map((f) => figureWords(f, 'bytes'))).toEqual(['Not measured', 'No figure yet', '–', 'Freed']);
  });

  it('added up with an estimate is an estimate, and with one missing is at least that', () => {
    expect(sumOf([is(1), is(2, 'about')])).toEqual(is(3, 'about'));
    expect(sumOf([is(1), is(2, 'about'), UNMEASURED])).toEqual(is(3, 'least'));
    expect(sumOf([NONE, is(4)])).toEqual(is(4));
    expect(sumOf([UNMEASURED, WAITING])).toEqual(WAITING);
    expect(sumOf([UNMEASURED])).toEqual(UNMEASURED);
    expect(sumOf([])).toEqual(NONE);
  });
});

describe('a row no source knows anything of', () => {
  const [desktop, running, suspended]: readonly TaskRow[] = rowsOf({ place: 'Technology', running: [RUNNING], suspended: [LEFT], readings: new Map(), silent: new Map(), hosts: new Map() });
  it('says so in every column but the ones it has no figure for', () => {
    expect(running.figures.mem).toEqual(UNMEASURED);
    expect(running.figures.kept).toEqual(NONE);
    expect(running.figures.opened).toEqual(is(1000));
    expect(desktop.id).toBe(DESKTOP_ROW);
    expect(suspended.id).toBe(suspendedRow('s'));
    expect(suspended.figures.mem).toEqual(said('Freed'));
    expect(suspended.figures.kept).toEqual(is(4096));
    expect(suspended.figures.cpu).toEqual(NONE);
  });
  it('that handed nothing over when it stopped has nothing on disk, and no zero either', () => {
    const [, row] = rowsOf({ place: '', running: [], suspended: [{ ...LEFT, kept: null }], readings: new Map(), silent: new Map(), hosts: new Map() });
    expect(row.figures.kept).toEqual(NONE);
    expect(detailsOf(row)[0].rows[1]).toMatchObject({ label: 'Kept on disk', words: '–', source: 'It had nothing unsaved, and opens from its start' });
  });
  it('has what a source read of it, by its id', () => {
    const rows: readonly TaskRow[] = rowsOf({ place: 'Technology', running: [RUNNING], suspended: [LEFT], readings: new Map([['a', { mem: is(5) }], [suspendedRow('s'), { kept: is(7) }]]), silent: new Map(), hosts: new Map() });
    expect([rows[1].figures.mem, rows[2].figures.kept]).toEqual([is(5), is(7)]);
  });
});

describe('the large icons and their pages, with nothing known', () => {
  const nothing: World = { machine: { kind: 'missing', why: 'older' }, storage: { kind: 'unmeasured', why: 'The server stores no files.' }, net: { kind: 'missing', why: 'older' }, history: [], rows: rowsOf({ place: 'Technology', running: [RUNNING], suspended: [{ ...LEFT, kept: null }], readings: new Map(), silent: new Map(), hosts: new Map([[RUNNING.key, { kind: 'unreported' }]]) }) };
  it('hold no number at all', () => {
    expect(tilesOf(nothing).map((t) => t.words)).toEqual([...Array(5).fill('Not measured'), 'Not reported']);
    for (const { id } of PAGES) {
      const foot: ReturnType<typeof footOf> = footOf(id, nothing);
      expect(foot.graph.kind).toBe('none');
      expect(foot.facts.flatMap((f) => f.rows).filter((r) => r.label !== 'Apps that do not say').every((r) => (!r.measured || r.words === '–') && !/\d/.test(r.words))).toBe(true);
    }
  });
  it('say why where the agent said why', () => {
    const { graph } = footOf('cpu', nothing);
    expect(graph.kind === 'none' && graph.text).toMatch(/too old/);
  });
  it('say in one sentence why there is no GPU', () => {
    const { graph } = footOf('gpu', nothing);
    expect(graph.kind === 'none' && graph.text).toBe(`${NO_GPU}.`);
    expect(NO_GPU).not.toMatch(/[.]/);
  });
  it('say of work that no app reports it', () => {
    expect(footOf('work', nothing).graph).toMatchObject({ head: 'Not reported' });
    expect(tilesOf({ ...nothing, rows: rowsOf({ place: '', running: [RUNNING], suspended: [], readings: new Map(), silent: new Map(), hosts: new Map() }) }).at(-1)?.words).toBe('No figure yet');
  });
});
