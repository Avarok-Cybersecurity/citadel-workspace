/**
 * What the six large icons say, and what stands at the foot of the page each one opens: a graph
 * and two groups of figures, each group naming where it comes from. Pure.
 */
import { MISSING_WORDS } from '@/lib/about/figures';
import type { MachineNow } from '@/lib/about/watch-machine';
import { PAGES, type ColumnId, type Page, type PageId } from './columns';
import { figureWords, inUnit, is, NOT_MEASURED, numberOf, sumOf, UNMEASURED, WAITING, type Figure, type Unit } from './figure';
import { percentTop, type Point, type Series } from './history';
import type { TaskRow } from './rows';

/** The person's storage on the workspace's server. */
export type StorageNow =
  | { readonly kind: 'waiting' }
  | { readonly kind: 'unmeasured'; readonly why: string }
  | { readonly kind: 'is'; readonly used: number; /** In bytes. */ readonly limit: number };

export interface World { readonly machine: MachineNow; readonly storage: StorageNow; readonly history: readonly Point[]; /** Every row there is, whatever is listed. */ readonly rows: readonly TaskRow[] }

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

/** What the graph is drawn from, out of one reading. */
export function pointOf(at: number, { machine }: Pick<World, 'machine'>): Point {
  const { used, cpu }: Computer = computerOf(machine);
  return { at, mem: numberOf(used), cpu: numberOf(cpu), up: null, dn: null };
}

export interface Tile { readonly id: PageId; readonly label: string; readonly words: string; /** One line of scale; empty for none. */ readonly scale: string; readonly measured: boolean }
const short = (f: Figure, unit: Unit): string => figureWords(f, unit).replace('.00 ', ' ');

export function tilesOf(world: World): readonly Tile[] {
  const pc: Computer = computerOf(world.machine);
  const { storage } = world;
  const used: Figure = storage.kind === 'is' ? is(storage.used) : storage.kind === 'waiting' ? WAITING : UNMEASURED;
  const of: Readonly<Record<PageId, { readonly figure: Figure; readonly unit: Unit; readonly scale: string }>> = {
    mem: { figure: pc.used, unit: 'bytes', scale: `of ${short(pc.total, 'bytes')}` },
    cpu: { figure: pc.cpu, unit: 'percent', scale: `of all ${figureWords(pc.cores, 'count')} cores` },
    disk: { figure: used, unit: 'bytes', scale: storage.kind === 'is' ? `of ${short(is(storage.limit), 'bytes')}` : '' },
    net: { figure: UNMEASURED, unit: 'rate', scale: '' },
    gpu: { figure: UNMEASURED, unit: 'percent', scale: '' },
    work: { figure: UNMEASURED, unit: 'count', scale: '' },
  };
  return PAGES.map(({ id, label }: Page): Tile => { const { figure, unit, scale } = of[id]; const measured: boolean = figure.kind === 'is'; return { id, label, words: figureWords(figure, unit), scale: measured ? scale : '', measured }; });
}

export interface Fact { readonly label: string; readonly words: string; readonly measured: boolean }
export interface Facts { readonly rows: readonly Fact[]; readonly source: string }
export interface Line { readonly series: Series; readonly words: string; readonly label: string }
export type Graph =
  | { readonly kind: 'line'; readonly lines: readonly Line[]; readonly max: number; readonly unit: Unit; readonly top: string; readonly half: string }
  | { readonly kind: 'meter'; readonly share: number; readonly words: string; readonly of: string }
  | { readonly kind: 'none'; readonly head: string; readonly text: string };
export interface Foot { readonly title: string; readonly about: string; readonly graph: Graph; readonly facts: readonly [Facts, Facts] }

const fact = (label: string, figure: Figure, unit: Unit): Fact => ({ label, words: figureWords(figure, unit), measured: figure.kind !== 'unmeasured' && figure.kind !== 'waiting' });
const unmeasured = (...labels: readonly string[]): readonly Fact[] => labels.map((l: string): Fact => fact(l, UNMEASURED, 'count'));

/** What the rows of one kind come to in a column. */
const together = (rows: readonly TaskRow[], kind: TaskRow['kind'], column: ColumnId): Figure => sumOf(rows.filter((r: TaskRow): boolean => r.kind === kind).map((r: TaskRow): Figure => r.figures[column]));

/** A line once there is a figure; before that, why there is none. */
function lineOr(figure: Figure, max: number, unit: Unit, why: string, series: Series): Graph {
  if (figure.kind === 'waiting') return { kind: 'none', head: 'No figures yet', text: 'The first ones arrive in a moment.' };
  if (figure.kind !== 'is') return { kind: 'none', head: NOT_MEASURED, text: why };
  return { kind: 'line', lines: [{ series, words: figureWords(figure, unit), label: 'now' }], max, unit, top: inUnit(max, unit), half: inUnit(max / 2, unit) };
}

const AGENT: string = 'From your Citadel agent';
const NO_WORK: string = 'Apps do not report the work they send out yet';

export function footOf(page: PageId, world: World): Foot {
  const pc: Computer = computerOf(world.machine);
  const why: string = world.machine.kind === 'missing' ? MISSING_WORDS[world.machine.why] : 'Your Citadel agent does not say.';
  const { storage, history, rows } = world;
  switch (page) {
    case 'mem': return {
      title: 'Memory', about: 'this computer, last minute', graph: lineOr(pc.used, numberOf(pc.total) ?? 1, 'bytes', why, 'mem'),
      facts: [{ rows: [fact('This computer', pc.total, 'bytes'), fact('In use', pc.used, 'bytes'), fact('Free', pc.free, 'bytes')], source: AGENT }, { rows: [fact('Apps', together(rows, 'running', 'mem'), 'bytes'), fact('The desktop', together(rows, 'desktop', 'mem'), 'bytes'), fact('Kept on disk', together(rows, 'suspended', 'kept'), 'bytes')], source: '≈ is this browser’s estimate' }],
    };
    case 'cpu': return {
      title: 'CPU', about: 'this computer, share of all its cores', graph: lineOr(pc.cpu, percentTop(Math.max(0, ...history.map((p: Point): number => p.cpu ?? 0))), 'percent', why, 'cpu'),
      facts: [{ rows: [fact('Apps', together(rows, 'running', 'cpu'), 'percent'), fact('The desktop', together(rows, 'desktop', 'cpu'), 'percent')], source: 'Of one core. ≥ is this window’s own' }, { rows: [fact('This computer, in use', pc.cpu, 'percent'), fact('Idle', pc.idle, 'percent'), fact('Cores', pc.cores, 'count')], source: AGENT }],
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
    case 'net': return {
      title: 'Network', about: '', graph: { kind: 'none', head: NOT_MEASURED, text: 'What apps send and receive is not read yet.' },
      facts: [{ rows: unmeasured('Sent now', 'Received now', 'Apps on the network'), source: 'Nothing here is guessed' }, { rows: unmeasured('Sent', 'Received', 'To helpers, for work'), source: 'Nothing here is guessed' }],
    };
    case 'gpu': return {
      title: 'GPU load', about: '', graph: { kind: 'none', head: NOT_MEASURED, text: 'A page cannot read the GPU. Your Citadel agent can; it does not report it yet.' },
      facts: [{ rows: unmeasured('GPU load', 'GPU memory', 'Per app'), source: 'Nothing here is guessed' }, { rows: unmeasured('Units sent to a GPU', 'Apps that sent them', 'Done on'), source: NO_WORK }],
    };
    case 'work': return {
      title: 'Work on other computers', about: '', graph: { kind: 'none', head: NOT_MEASURED, text: `${NO_WORK}, so where it is done cannot be shown.` },
      facts: [{ rows: unmeasured('Units running', 'Units done', 'Units waiting'), source: NO_WORK }, { rows: unmeasured('Sent for work', 'Received for work'), source: NO_WORK }],
    };
  }
}
