/** What a row is called, wherever it stands: its app, its icon, what is open in it, and where it is when not here. */
import { Pause } from 'lucide-react';
import type { TaskRow } from '@/lib/desktop/task-manager/rows';
import { DeskGlyph } from '../DeskGlyph';
import type { DeskEntry } from '../desk-entries';
import { DesktopIcon } from './task-icons';

export type Glyphs = ReadonlyMap<string, DeskEntry>;
export const openOf = ({ open, elsewhere }: TaskRow): string => [open, elsewhere === null ? '' : `on ${elsewhere}`].filter((s: string): boolean => s !== '').join(' · ');

/** Said of a row whose app answers nothing; empty for one that does. */
export const silentWords = ({ silent }: TaskRow): string => (silent === null ? '' : `Not answering · ${silent} s`);

/** What a screen reader calls the row. */
export const rowName = (row: TaskRow): string => [row.app, openOf(row), row.kind === 'suspended' ? 'suspended' : '', silentWords(row)].filter((s: string): boolean => s !== '').join(', ');

export function TaskGlyph({ row, glyphs, size }: { row: TaskRow; glyphs: Glyphs; size: number }): JSX.Element {
  const entry: DeskEntry | undefined = glyphs.get(row.id);
  return (
    <span className="tm-plate" data-suspended={row.kind === 'suspended'} style={{ width: `${size}px`, height: `${size}px` }}>
      {entry === undefined ? <DesktopIcon /> : <DeskGlyph entry={entry} size={size} />}
      {row.kind === 'suspended' && <span className="tm-badge" aria-hidden="true"><Pause /></span>}
      {row.silent !== null && <span className="tm-badge" data-silent aria-hidden="true">!</span>}
    </span>
  );
}
