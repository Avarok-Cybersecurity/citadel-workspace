import { describe, expect, it } from 'vitest';
import type { MachineNow } from '@/lib/about/watch-machine';
import { computerOf, footOf, pointOf, tilesOf, type Graph, type StorageNow, type World } from '../pages';
import { is, WAITING } from '../figure';
import { DESKTOP_ROW, rowsOf, type Running, type TaskRow } from '../rows';
import { NO_NET } from '../net-reads';
import { areaOf, pathOf, percentTop, pointAt, roundTop, withPoint, type Point } from '../history';

const GB: bigint = 1024n ** 3n;
const answer = (percent: number | null): MachineNow => ({ kind: 'live', answer: {
  cid: 0n, request_id: 'r', agent: { version: '1', uptime_s: 1n, memory_bytes: null, cpu_percent: null },
  machine: { cpu: percent === null ? null : { percent, per_core: [percent, 90] }, cores: 8, memory_used_bytes: 6n * GB, memory_total_bytes: 16n * GB, system: 'macOS', system_version: null, architecture: 'aarch64' },
} });
const STORED: StorageNow = { kind: 'is', used: 2 * Number(GB), limit: 10 * Number(GB) };
const point = (at: number, cpu: number | null): Point => ({ at, mem: null, cpu, up: null, dn: null });

describe('this computer', () => {
  const APP: Running = { key: 'a', app: 'Notepad', open: 'List', elsewhere: null, openedAt: 1000, suspends: true };
  const rows: readonly TaskRow[] = rowsOf({ place: 'Technology', running: [APP], suspended: [], readings: new Map([[DESKTOP_ROW, { mem: is(Number(GB), 'about'), cpu: is(4, 'least') }], ['a', { mem: is(Number(GB)), cpu: is(60) }]]), silent: new Map(), hosts: new Map() });
  it('is what the apps and the desktop are measured against, and what is free is what is left', () => {
    const world: World = { machine: answer(25), storage: STORED, net: null, history: [], rows };
    expect(tilesOf(world).slice(0, 3).map((t) => `${t.words} ${t.scale}`)).toEqual(['≈ 2.00 GB of 16 GB', '≥ 8.0 % of all 8 cores', '2.00 GB of 10 GB']);
    expect(footOf('mem', world).facts[0].rows.map((r) => r.words)).toEqual(['16.00 GB', '6.00 GB', '10.00 GB']);
    expect(footOf('cpu', world).facts[1].rows.map((r) => r.words)).toEqual(['25.0 %', '75.0 %', '8']);
  });
  it('has the apps and the desktop measured against all its cores, in the icon and in the graph alike', () => {
    const world: World = { machine: answer(25), storage: STORED, net: null, history: [], rows };
    expect(footOf('cpu', world)).toMatchObject({ about: 'apps and the desktop, share of all 8 cores', graph: { lines: [{ words: '≥ 8.0 %' }] } });
    expect(tilesOf({ ...world, machine: { kind: 'missing', why: 'older' } })[1]).toMatchObject({ words: 'Not measured', scale: '' });
    expect(tilesOf({ ...world, machine: { kind: 'asking' } })[1]).toMatchObject({ words: 'No figure yet', scale: '' });
  });
  it('that no agent reads has no size to measure them against', () => {
    expect(tilesOf({ machine: { kind: 'missing', why: 'older' }, storage: STORED, net: null, history: [], rows })[0]).toMatchObject({ words: '≈ 2.00 GB', scale: '' });
  });
  it('has no CPU figure in its first reading, and is waited for before it', () => {
    expect(computerOf(answer(null)).cpu).toEqual(WAITING);
    expect(computerOf(answer(null)).cores).toEqual(is(8));
    expect(computerOf({ kind: 'asking' }).used).toEqual(WAITING);
    expect(pointOf(5, { machine: answer(null), memory: is(7), cpu: is(64), net: NO_NET })).toMatchObject({ at: 5, cpu: 8, mem: 7 });
    expect(pointOf(5, { machine: { kind: 'asking' }, memory: is(7), cpu: is(64), net: NO_NET }).cpu).toBeNull();
  });
});

describe('storage', () => {
  const graphOf = (storage: StorageNow): Graph => footOf('disk', { machine: { kind: 'asking' }, storage, net: null, history: [], rows: [] }).graph;
  it('is a share of its limit, and full where there is none to use', () => {
    expect(graphOf(STORED)).toMatchObject({ kind: 'meter', share: 0.2, of: 'of 10 GB' });
    expect(graphOf({ kind: 'is', used: 0, limit: 0 })).toMatchObject({ kind: 'meter', share: 1, of: 'of 0 B' });
    expect(graphOf({ kind: 'waiting' }).kind).toBe('none');
  });
});

describe('the last minute', () => {
  it('keeps a minute, and one point for one moment', () => {
    const kept: readonly Point[] = [0, 30_000, 61_000, 61_000].reduce((all: readonly Point[], at) => withPoint(all, point(at, 1)), []);
    expect(kept.map((p) => p.at)).toEqual([30_000, 61_000]);
  });
  it('is drawn where it was read, and a pause in it is a gap', () => {
    const line: string = pathOf([point(0, 0), point(1000, 50), point(40_000, 50), point(41_000, 100)], 'cpu', 100, 60, 100);
    expect(line).toBe('M19.0 100.0L20.0 50.0M59.0 50.0L60.0 0.0');
    expect(pathOf([point(0, 1)], 'cpu', 100, 60, 100)).toBe('');
  });
  it('answers for a moment ago with the reading nearest to it, or with none', () => {
    const all: readonly Point[] = [point(0, 1), point(10_000, 2)];
    expect(pointAt(all, 9_000)?.cpu).toBe(1);
    expect(pointAt(all, 50_000)).toBeNull();
    expect(pointAt([], 0)).toBeNull();
  });
  it('has an axis that its line fits under', () => {
    expect([percentTop(0), percentTop(9.5), percentTop(39), percentTop(99)]).toEqual([10, 20, 60, 100]);
    expect(roundTop(497 * 1024 ** 2, 1024)).toBe(600 * 1024 ** 2);
    expect(roundTop(950 * 1024, 1024)).toBe(2000 * 1024);
  });
});

it('a graph is filled under each run of its line, and under nothing else', () => {
  expect(areaOf('M0 4L5 2M8 1L9 3L10 3', 10)).toBe('M0 4L5 2L5 10L0 10ZM8 1L9 3L10 3L10 10L8 10Z');
  expect([areaOf('', 10), areaOf('M3 3', 10)]).toEqual(['', '']);
});
