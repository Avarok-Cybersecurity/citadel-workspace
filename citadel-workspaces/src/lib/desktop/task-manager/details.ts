/** What the details of one row say: each figure, and under it where it comes from. Pure. */
import { COLUMNS, type ColumnId } from './columns';
import { figureWords, type Figure } from './figure';
import type { TaskRow } from './rows';

export interface DetailRow { readonly label: string; readonly words: string; readonly measured: boolean; readonly source: string }
export interface DetailSection { readonly head: string; readonly rows: readonly DetailRow[] }

const wordsOf = (row: TaskRow, id: ColumnId): string => figureWords(row.figures[id], COLUMNS[id].unit);
const measuredOf = (f: Figure): boolean => f.kind !== 'unmeasured' && f.kind !== 'waiting';

/** Said under a figure that is there; one that is not says why not. */
interface Source { readonly id: ColumnId; readonly label: string; readonly known: string; readonly unknown: string }
const RUNNING: readonly Source[] = [
  { id: 'mem', label: 'Memory', known: '', unknown: 'The app’s worker does not report it yet' },
  { id: 'cpu', label: 'CPU, of one core', known: '', unknown: 'The time in its calls is not measured yet' },
  { id: 'up', label: 'Sent / s', known: '', unknown: 'Not read from your Citadel agent yet' },
  { id: 'dn', label: 'Received / s', known: '', unknown: '' },
  { id: 'disk', label: 'Stored', known: 'The file it is open on', unknown: 'It is open on no file of yours. What an app stores by itself is not measured' },
  { id: 'gpu', label: 'GPU', known: '', unknown: 'A page cannot read the GPU' },
];
const DESKTOP: readonly Source[] = [
  { id: 'mem', label: 'Memory', known: '', unknown: 'Not read yet' },
  { id: 'cpu', label: 'CPU, of one core', known: '', unknown: 'A browser does not say what a page takes' },
  { id: 'gpu', label: 'GPU', known: '', unknown: 'A page cannot read the GPU' },
];

export function detailsOf(row: TaskRow): readonly DetailSection[] {
  const one = (label: string, id: ColumnId, source: string): DetailRow => ({ label, words: wordsOf(row, id), measured: measuredOf(row.figures[id]), source });
  if (row.kind === 'suspended') {
    return [{ head: 'Suspended', rows: [
      one('Memory', 'mem', 'The app is stopped. Nothing of it is in memory'), one('Kept on disk', 'kept', 'What it handed over when it stopped, kept encrypted on this device'),
      ...(row.holds === '' ? [] : [{ label: 'It says', words: row.holds, measured: true, source: 'The app’s own line' }]), one('Since', 'opened', ''),
    ] }];
  }
  const sources: readonly Source[] = row.kind === 'desktop' ? DESKTOP : RUNNING;
  return [
    { head: 'On this computer', rows: sources.map(({ id, label, known, unknown }: Source): DetailRow => one(label, id, measuredOf(row.figures[id]) ? known : unknown)) },
    ...(row.kind === 'desktop' ? [] : [{ head: 'Work sent to other computers', rows: [one('Units running', 'urun', 'Apps do not report the work they send out yet')] }]),
  ];
}
