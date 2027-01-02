/** What the details of one row say: each figure, and under it where it comes from. Pure. */
import { SHARED_FIGURE, SHARED_WHERE } from './net-reads';
import { COLUMNS, type ColumnId } from './columns';
import { handedOut, NOT_REPORTED, othersOf, totalsOf, WHY_NOT_REPORTED, type HostTotals } from './hosts';
import { timeOfDay } from '../time-of-day';
import { figureWords, inUnit, NO_FIGURE_YET, NO_GPU, type Figure } from './figure';
import type { TaskRow } from './rows';

export interface DetailRow { readonly label: string; readonly words: string; readonly measured: boolean; readonly source: string }
export interface DetailSection { readonly head: string; readonly rows: readonly DetailRow[] }

const wordsOf = (row: TaskRow, id: ColumnId): string => figureWords(row.figures[id], COLUMNS[id].unit);
const measuredOf = (f: Figure): boolean => f.kind !== 'unmeasured' && f.kind !== 'waiting';

/** Said under a figure that is there; one that is not says why not. */
interface Source { readonly id: ColumnId; readonly label: string; readonly known: string; readonly unknown: string }
const NO_NET_HERE: string = 'No Citadel agent here counts its web requests';
const RUNNING: readonly Source[] = [
  { id: 'mem', label: 'Memory', known: 'The app’s own memory, from its worker', unknown: 'The app runs in no worker of its own just now' },
  { id: 'cpu', label: 'CPU, of one core', known: 'The time inside its calls, as the app’s host measures it', unknown: 'The app runs in no worker of its own just now' },
  { id: 'cput', label: 'CPU time', known: 'Since it opened', unknown: '' },
  { id: 'up', label: 'Sent / s', known: 'Its web requests, by your Citadel agent. What it sends to members is not in it', unknown: NO_NET_HERE },
  { id: 'dn', label: 'Received / s', known: '', unknown: '' },
  { id: 'sent', label: 'Sent', known: 'Since your Citadel agent started', unknown: '' },
  { id: 'recv', label: 'Received', known: '', unknown: '' },
  { id: 'disk', label: 'Stored', known: 'The file it is open on', unknown: 'It is open on no file of yours. What an app stores by itself is not measured' },
  { id: 'gpu', label: 'GPU', known: '', unknown: NO_GPU },
];
const DESKTOP: readonly Source[] = [
  { id: 'mem', label: 'Memory', known: '', unknown: 'Not read yet' },
  { id: 'cpu', label: 'CPU, of one core', known: '', unknown: 'A browser does not say what a page takes' },
  { id: 'gpu', label: 'GPU', known: '', unknown: NO_GPU },
];

function workSection({ hosts, at }: TaskRow): DetailSection {
  const head: string = 'Work sent to other computers';
  if (hosts.kind !== 'known') return { head, rows: [hosts.kind === 'waiting' ? { label: 'Units', words: NO_FIGURE_YET, measured: false, source: '' } : { label: 'Units', words: NOT_REPORTED, measured: false, source: `${WHY_NOT_REPORTED}.` }] };
  if (!handedOut(hosts)) return { head, rows: [{ label: 'Units', words: 'None', measured: true, source: 'All of its work is done on this computer' }] };
  const { done, running, sent, received, share }: HostTotals = totalsOf(othersOf(hosts));
  return { head, rows: [
    { label: 'Units', words: `${done} done · ${running} running · ${hosts.waiting} waiting`, measured: true, source: 'The app’s own report' },
    { label: 'Done elsewhere', words: `≈ ${share} %`, measured: true, source: `Of its compute time${at === null ? '' : ` since ${timeOfDay(at)}`}. Another computer counts for as long as it holds work` },
    { label: 'Sent', words: inUnit(sent, 'bytes'), measured: true, source: '' }, { label: 'Received', words: inUnit(received, 'bytes'), measured: true, source: '' },
  ] };
}

export function detailsOf(row: TaskRow): readonly DetailSection[] {
  const one = (label: string, id: ColumnId, source: string): DetailRow => ({ label, words: wordsOf(row, id), measured: measuredOf(row.figures[id]), source });
  if (row.kind === 'suspended') {
    return [{ head: 'Suspended', rows: [
      one('Memory', 'mem', 'The app is stopped. Nothing of it is in memory'), one('Kept on disk', 'kept', row.figures.kept.kind === 'none' ? 'It had nothing unsaved, and opens from its start' : 'What it handed over when it stopped, kept encrypted on this device'),
      ...(row.holds === '' ? [] : [{ label: 'It says', words: row.holds, measured: true, source: 'The app’s own line' }]), one('Since', 'opened', ''),
    ] }];
  }
  const sources: readonly Source[] = row.kind === 'desktop' ? DESKTOP : RUNNING;
  return [
    { head: 'On this computer', rows: sources.map(({ id, label, known, unknown }: Source): DetailRow => one(label, id, id === 'cpu' && row.silent !== null ? `It has been inside one call for ${row.silent} s` : row.figures[id] === SHARED_FIGURE ? SHARED_WHERE : measuredOf(row.figures[id]) ? known : unknown)) },
    ...(row.kind === 'desktop' ? [] : [workSection(row)]),
  ];
}
