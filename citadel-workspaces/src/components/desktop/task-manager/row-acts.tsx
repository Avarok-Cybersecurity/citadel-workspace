/** The buttons for one row, the same over the list and in its details. */
import { Download, Pause, Play, Trash2, X, type LucideIcon } from 'lucide-react';
import { Store } from '../desktop-icons';
import { AGAIN, type Again, type TaskRow } from '@/lib/desktop/task-manager/rows';
import { offFor, type RowActs } from '@/lib/desktop/task-manager/menus';

export interface RowButton { readonly id: string; readonly label: string; readonly Icon: LucideIcon; /** Why not, just now; null when it can be. */ readonly off: string | null; readonly danger: boolean; readonly run: () => void }

const GLYPH: Readonly<Record<Again, LucideIcon>> = { resume: Play, save: Download, install: Store };
/** `row` null: what there will be to do, once one is chosen. The desktop itself has nothing that can be done with it. */
export function buttonsFor(row: TaskRow | null, acts: RowActs, ask: (row: TaskRow) => void): readonly RowButton[] {
  const one = (id: string, label: string, Icon: LucideIcon, off: string | null, run: (r: TaskRow) => void, danger: boolean = false): RowButton => ({ id, label, Icon, off, danger, run: (): void => { if (row !== null && off === null) run(row); } });
  if (row?.kind === 'desktop') return [];
  if (row !== null && row.again !== null) return [one('resume', AGAIN[row.again], GLYPH[row.again], null, acts.resume), one('throw', 'Throw away…', Trash2, null, ask, true)];
  return [one('suspend', 'Suspend', Pause, offFor(row, 'suspend'), acts.suspend), one('close', 'Close', X, offFor(row, 'close'), acts.close)];
}

/** One that cannot be done stays where the keyboard finds it, and says why. */
export function ActButton({ button: { id, label, Icon, off, danger, run } }: { button: RowButton }): JSX.Element {
  return (
    <button type="button" className="tm-act" data-danger={danger} aria-disabled={off !== null} title={off ?? label} onClick={run} data-testid={`tm-act-${id}`}>
      <Icon aria-hidden /><span>{label}</span>{off !== null && <span className="sr-only">. {off}</span>}
    </button>
  );
}
