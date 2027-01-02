/**
 * What the large icons say, and what stands at the foot of the page each one opens: a graph
 * and two groups of figures, each group naming where it comes from. Pure.
 */
import { NET_MISSING_WORDS, ratesTogether, type NetAnswer, type NetNow } from './net-reads';
import { MISSING_WORDS } from '@/lib/about/figures';
import type { MachineNow } from '@/lib/about/watch-machine';
import { PAGES, type ColumnId, type Page, type PageId } from './columns';
import { figureWords, inUnit, is, NO_FIGURE_YET, NO_GPU, NOT_MEASURED, numberOf, sumOf, UNMEASURED, WAITING, type Figure, type Unit } from './figure';
import { percentTop, roundTop, type Point, type Series } from './history';
import { NOT_REPORTED, type Hosts } from './hosts';
import { helpersOf, helpWords, runningOn, type Helper } from './work-map';
import type { TaskRow } from './rows';

/** The person's storage on the workspace's server. */
export type StorageNow =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'unmeasured'; readonly why: string }
  | { readonly kind: 'is'; readonly used: number; /** In bytes. */ readonly limit: number };

export interface World { readonly machine: MachineNow; readonly storage: StorageNow; /** null before the agent's first answer. */ readonly net: NetAnswer | null; readonly history: readonly Point[]; /** Every row there is, whatever is listed. */ readonly rows: readonly TaskRow[] }

/** This computer, as the agent reads it: what is not known is not measured, and what is asked for is waited for. */
export interface Computer { readonly used: Figure; readonly total: Figure; readonly free: Figure; readonly cpu: Figure; readonly idle: Figure; readonly cores: Figure; readonly busiest: Figure }
export function computerOf(view: MachineNow): Computer {
  const every = (f: Figure): Computer => ({ used: f, total: f, free: f, cpu: f, idle: f, cores: f, busiest: f });
  if (view.kind === 'asking') return every(WAITING);
  if (view.kind === 'missing' || view.answer.machine === null) return every(UNMEASURED);
  const { memory_used_bytes: used, memory_total_bytes: total, cores, cpu } = view.answer.machine;
  const ofCpu = (n: number | undefined): Figure => (n === undefined ? WAITING : is(n));
  return {
    used: is(Number(used)), total: is(Number(total)), free: is(Number(total - used)), cores: is(cores),
    cpu: ofCpu(cpu?.percent), idle: ofCpu(cpu === null ? undefined : 100 - cpu.percent), busiest: ofCpu(cpu === null || cpu.per_core.length === 0 ? undefined : Math.max(...cpu.per_core)),
  };
}

/** A share of one core as a share of all of them; not known while how many there are is not. */
const ofAllCores = (share: Figure, { cores }: Computer): Figure => (share.kind !== 'is' ? share : cores.kind !== 'is' ? cores : is(share.n / cores.n, share.sign));

/** What the graph is drawn from, out of one reading. */
export function pointOf(at: number, { machine, memory, cpu, net }: Pick<World, 'machine'> & { /** The apps' and the desktop's. */ readonly memory: Figure; /** Theirs, of one core. */ readonly cpu: Figure; readonly net: NetNow }): Point {
  return { at, mem: numberOf(memory), cpu: numberOf(ofAllCores(cpu, computerOf(machine))), ...ratesTogether(net) };
}

const APPS_AND_DESKTOP: readonly TaskRow['kind'][] = ['desktop', 'running'];
/** What the rows of these kinds come to in a column. */
const together = (rows: readonly TaskRow[], kinds: readonly TaskRow['kind'][], column: ColumnId): Figure => sumOf(rows.filter((r: TaskRow): boolean => kinds.includes(r.kind)).map((r: TaskRow): Figure => r.figures[column]));

/** What the apps and the desktop take of all cores. */
const cpuOf = (rows: readonly TaskRow[], pc: Computer): Figure => ofAllCores(together(rows, APPS_AND_DESKTOP, 'cpu'), pc);

export interface Tile { readonly id: PageId; readonly label: string; readonly words: string; /** One line of scale; empty for none. */ readonly scale: string; readonly measured: boolean }
const short = (f: Figure, unit: Unit): string => figureWords(f, unit).replace('.00 ', ' ');

/** Sent and received in one short line, in the unit that suits the larger. */
function bothWays(up: Figure, dn: Figure): Omit<Tile, 'id' | 'label'> {
  if (up.kind !== 'is' || dn.kind !== 'is') return { words: figureWords(up, 'rate'), scale: '', measured: false };
  const mega: boolean = Math.max(up.n, dn.n) >= 1000 * 1024;
  const of = (n: number): string => { const v: number = n / (mega ? 1024 ** 2 : 1024); return v === 0 ? '0' : v < 10 ? v.toFixed(1) : String(Math.round(v)); };
  return { words: `↑ ${of(up.n)} ↓ ${of(dn.n)}`, scale: `${mega ? 'MB/s' : 'KB/s'}${up.sign === 'least' || dn.sign === 'least' ? ', or more' : ''}`, measured: true };
}

/** Why it is not known what is out, where no app says; null where one does, or none runs. */
function unknown(rows: readonly TaskRow[]): Extract<Graph, { kind: 'none' }> | null {
  const apps: readonly Hosts[] = rows.filter((r: TaskRow): boolean => r.kind === 'running').map((r: TaskRow): Hosts => r.hosts);
  if (apps.length === 0 || apps.some((h: Hosts): boolean => h.kind === 'known')) return null;
  return apps.some((h: Hosts): boolean => h.kind === 'waiting') ? { kind: 'none', head: NO_FIGURE_YET, text: 'The first ones arrive in a moment.' } : { kind: 'none', head: NOT_REPORTED, text: 'No app that runs says what other computers do for it.' };
}
/** What is out at other computers; not a zero where no app says. */
function workOut(rows: readonly TaskRow[]): Omit<Tile, 'id' | 'label'> {
  const why: ReturnType<typeof unknown> = unknown(rows);
  if (why !== null) return { words: why.head, scale: '', measured: false };
  const helpers: readonly Helper[] = helpersOf(rows);
  return { words: `${runningOn(helpers)} out`, scale: helpers.length === 0 ? 'no helpers' : `${helpers.length} ${helpers.length === 1 ? 'helper' : 'helpers'}`, measured: true };
}

export function tilesOf(world: World): readonly Tile[] {
  const pc: Computer = computerOf(world.machine);
  const { storage } = world;
  const used: Figure = storage.kind === 'is' ? is(storage.used) : storage.kind === 'waiting' ? WAITING : UNMEASURED;
  const of: Readonly<Record<Exclude<PageId, 'net' | 'work'>, { readonly figure: Figure; readonly unit: Unit; readonly scale: string }>> = {
    mem: { figure: together(world.rows, APPS_AND_DESKTOP, 'mem'), unit: 'bytes', scale: pc.total.kind === 'is' ? `of ${short(pc.total, 'bytes')}` : '' },
    cpu: { figure: cpuOf(world.rows, pc), unit: 'percent', scale: `of all ${figureWords(pc.cores, 'count')} cores` },
    disk: { figure: used, unit: 'bytes', scale: storage.kind === 'is' ? `of ${short(is(storage.limit), 'bytes')}` : '' },
    gpu: { figure: UNMEASURED, unit: 'percent', scale: '' },
  };
  return PAGES.map(({ id, label }: Page): Tile => {
    if (id === 'net') return { id, label, ...bothWays(together(world.rows, ['running'], 'up'), together(world.rows, ['running'], 'dn')) };
    if (id === 'work') return { id, label, ...workOut(world.rows) };
    const { figure, unit, scale } = of[id];
    const measured: boolean = figure.kind === 'is';
    return { id, label, words: figureWords(figure, unit), scale: measured ? scale : '', measured };
  });
}

export interface Fact { readonly label: string; readonly words: string; readonly measured: boolean }
export interface Facts { readonly rows: readonly Fact[]; readonly source: string }
export interface Line { readonly series: Series; readonly words: string; readonly label: string }
export type Graph =
  | { readonly kind: 'line'; readonly lines: readonly Line[]; readonly max: number; readonly unit: Unit; readonly top: string; readonly half: string }
  | { readonly kind: 'meter'; readonly share: number; readonly words: string; readonly of: string }
  /** The computers that help, around this one. */
  | { readonly kind: 'map'; readonly helpers: readonly Helper[] }
  | { readonly kind: 'none'; readonly head: string; readonly text: string };
export interface Foot { readonly title: string; readonly about: string; readonly graph: Graph; readonly facts: readonly Facts[] }

const fact = (label: string, figure: Figure, unit: Unit): Fact => ({ label, words: figureWords(figure, unit), measured: figure.kind !== 'unmeasured' && figure.kind !== 'waiting' });
const unmeasured = (...labels: readonly string[]): readonly Fact[] => labels.map((l: string): Fact => fact(l, UNMEASURED, 'count'));

/** A line once there is a figure; before that, why there is none. */
function lineOr(figure: Figure, max: number, unit: Unit, why: string, series: Series): Graph {
  if (figure.kind === 'waiting') return { kind: 'none', head: 'No figures yet', text: 'The first ones arrive in a moment.' };
  if (figure.kind !== 'is') return { kind: 'none', head: NOT_MEASURED, text: why };
  return { kind: 'line', lines: [{ series, words: figureWords(figure, unit), label: 'now' }], max, unit, top: inUnit(max, unit), half: inUnit(max / 2, unit) };
}

const AGENT: string = 'From your Citadel agent';

export function footOf(page: PageId, world: World): Foot {
  const pc: Computer = computerOf(world.machine);
  const why: string = world.machine.kind === 'missing' ? MISSING_WORDS[world.machine.why] : 'Your Citadel agent does not say.';
  const { storage, history, rows, net } = world;
  switch (page) {
    case 'mem': return {
      title: 'Memory', about: 'apps and the desktop, last minute',
      graph: lineOr(together(rows, APPS_AND_DESKTOP, 'mem'), roundTop(Math.max(0, ...history.map((p: Point): number => p.mem ?? 0)), 1024), 'bytes', 'This browser does not say what a page takes, and no app runs in a worker of its own.', 'mem'),
      facts: [{ rows: [fact('This computer', pc.total, 'bytes'), fact('In use', pc.used, 'bytes'), fact('Free', pc.free, 'bytes')], source: AGENT }, { rows: [fact('Apps', together(rows, ['running'], 'mem'), 'bytes'), fact('The desktop', together(rows, ['desktop'], 'mem'), 'bytes'), fact('Suspended, kept on disk', together(rows, ['suspended'], 'kept'), 'bytes')], source: 'From each app’s worker. ≈ is an estimate' }],
    };
    case 'cpu': return {
      title: 'CPU', about: `apps and the desktop, share of ${pc.cores.kind === 'is' ? `all ${figureWords(pc.cores, 'count')}` : 'all'} cores`, graph: lineOr(cpuOf(rows, pc), percentTop(Math.max(0, ...history.map((p: Point): number => p.cpu ?? 0))), 'percent', why, 'cpu'),
      facts: [{ rows: [fact('Apps', together(rows, ['running'], 'cpu'), 'percent'), fact('The desktop', together(rows, ['desktop'], 'cpu'), 'percent')], source: 'Of one core. ≥ is this window’s own' }, { rows: [fact('This computer, in use', pc.cpu, 'percent'), fact('Idle', pc.idle, 'percent'), fact('Cores', pc.cores, 'count')], source: AGENT }],
    };
    case 'disk': {
      const left: Figure = storage.kind === 'is' ? is(Math.max(0, storage.limit - storage.used)) : storage.kind === 'waiting' ? WAITING : UNMEASURED;
      const used: Figure = storage.kind === 'is' ? is(storage.used) : left;
      return {
        title: 'Storage', about: 'your files on the workspace’s server',
        graph: storage.kind === 'waiting' ? { kind: 'none', head: 'No figures yet', text: 'Your files are being counted.' } : storage.kind === 'unmeasured' ? { kind: 'none', head: NOT_MEASURED, text: storage.why }
          : { kind: 'meter', share: storage.limit <= 0 ? 1 : Math.min(1, storage.used / storage.limit), words: inUnit(storage.used, 'bytes'), of: `of ${short(is(storage.limit), 'bytes')}` },
        facts: [{ rows: [fact('Your files', used, 'bytes'), fact('Free', left, 'bytes')], source: 'Counted from your own files' }, { rows: unmeasured('Read / s', 'Written / s', 'This computer’s disk'), source: 'A page cannot read a disk’s activity' }],
      };
    }
    case 'net': {
      const [up, dn]: readonly [Figure, Figure] = [together(rows, ['running'], 'up'), together(rows, ['running'], 'dn')];
      const max: number = roundTop(Math.max(0, ...history.map((p: Point): number => Math.max(p.up ?? 0, p.dn ?? 0))), 1024);
      const line: Graph = lineOr(up, max, 'rate', net?.kind === 'missing' ? NET_MISSING_WORDS[net.why] : 'No app here reaches the web through your Citadel agent.', 'up');
      const busy: number = rows.filter((r: TaskRow): boolean => r.kind === 'running' && (numberOf(r.figures.up) ?? 0) + (numberOf(r.figures.dn) ?? 0) > 0).length;
      return {
        title: 'Network', about: 'web requests of your apps, last minute',
        graph: line.kind !== 'line' ? line : { ...line, lines: [{ ...line.lines[0], label: 'sent' }, { series: 'dn', words: figureWords(dn, 'rate'), label: 'received' }] },
        facts: [
          { rows: [fact('Sent now', up, 'rate'), fact('Received now', dn, 'rate'), fact('Apps on the network', up.kind === 'is' ? is(busy) : up, 'count')], source: 'Web requests, by your agent' },
          { rows: [fact('Sent', together(rows, ['running'], 'sent'), 'bytes'), fact('Received', together(rows, ['running'], 'recv'), 'bytes')], source: 'Since your agent started' },
        ],
      };
    }
    case 'work': {
      const helpers: readonly Helper[] = helpersOf(rows);
      const silent: number = rows.filter((r: TaskRow): boolean => r.hosts.kind === 'unreported').length;
      const all = (label: string, column: ColumnId, unit: Unit): Fact => fact(label, sumOf(rows.filter((r: TaskRow): boolean => r.kind === 'running' && (r.hosts.kind === 'known' || unknown(rows) !== null)).map((r: TaskRow): Figure => r.figures[column])), unit);
      return {
        title: 'Computers that help', about: helpWords(helpers), graph: helpers.length === 0 ? unknown(rows) ?? { kind: 'none', head: 'No computer is helping right now', text: 'Work that apps send out runs on this computer, or waits.' } : { kind: 'map', helpers },
        facts: [{ rows: [all('Running elsewhere', 'urun', 'count'), all('Done elsewhere', 'udone', 'count'), all('Waiting', 'uwait', 'count'), all('Sent', 'wsent', 'bytes'), all('Received', 'wrecv', 'bytes'), ...(silent === 0 ? [] : [fact('Apps that do not say', is(silent), 'count')])], source: 'From the apps’ own reports' }],
      };
    }
    case 'gpu': return {
      title: 'GPU load', about: '', graph: { kind: 'none', head: NOT_MEASURED, text: `${NO_GPU}.` },
      facts: [{ rows: unmeasured('GPU load', 'GPU memory', 'Per app'), source: 'Nothing here is guessed' }],
    };
  }
}
