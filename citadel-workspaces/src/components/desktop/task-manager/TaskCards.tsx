/** The list on a phone: one card a row, with the figure of the page it is on. */
import { ChevronRight } from 'lucide-react';
import { COLUMNS, pageOf, type ColumnId, type PageId } from '@/lib/desktop/task-manager/columns';
import { figureWords } from '@/lib/desktop/task-manager/figure';
import { emptyOf, type Empty, type TaskRow } from '@/lib/desktop/task-manager/rows';
import { openOf, silentWords, TaskGlyph, type Glyphs } from './TaskName';

export function TaskCards({ rows, page, glyphs, onOpen }: { rows: readonly TaskRow[]; page: PageId; glyphs: Glyphs; onOpen: (id: string) => void }): JSX.Element {
  const main: ColumnId = pageOf(page).main;
  const empty: Empty = emptyOf(page, '');
  return (
    <ul className="tm-cards" data-testid="tm-cards">
      {rows.map((r: TaskRow): JSX.Element => (
        <li key={r.id}><button type="button" className="tm-card" data-kind={r.kind} data-silent={r.silent !== null} onClick={(): void => onOpen(r.id)} data-testid="tm-card">
          <TaskGlyph row={r} glyphs={glyphs} size={30} />
          <span className="tm-cn"><b>{r.app}</b><span>{[silentWords(r), r.kind === 'suspended' ? 'Suspended' : '', openOf(r), r.holds, r.kind === 'desktop' ? 'estimate' : ''].filter((s: string): boolean => s !== '').join(' · ')}</span></span>
          <span className="tm-cv" data-kind={r.figures[main].kind}>{figureWords(r.figures[main], COLUMNS[main].unit)}</span>
          <ChevronRight aria-hidden />
        </button></li>
      ))}
      {rows.length === 0 && <li className="tm-empty"><b>{empty.head}</b><span>{empty.text}</span></li>}
    </ul>
  );
}
