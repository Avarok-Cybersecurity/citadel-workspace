/** Everything known of one row: beside the list from md up, in place of it in a narrow window and on a phone. */
import { useEffect, useRef, type RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { detailsOf, type DetailRow, type DetailSection } from '@/lib/desktop/task-manager/details';
import { timeOfDay } from '@/lib/desktop/time-of-day';
import type { TaskRow } from '@/lib/desktop/task-manager/rows';
import { HostCards } from './TaskHosts';
import { ActButton, type RowButton } from './row-acts';
import { openOf, silentWords, TaskGlyph, type Glyphs } from './TaskName';

interface TaskDetailsProps { row: TaskRow; glyphs: Glyphs; buttons: readonly RowButton[]; whole: boolean; /** Takes back what runs for it on this computer. */ onStop: (host: string) => void; onClose: () => void }

export function TaskDetails({ row, glyphs, buttons, whole, onStop, onClose }: TaskDetailsProps): JSX.Element {
  const back: RefObject<HTMLButtonElement> = useRef<HTMLButtonElement>(null);
  // In place of the list there is nothing else for the keyboard to be on.
  useEffect((): void => { if (whole) back.current?.focus({ preventScroll: true }); }, [whole]);
  const since: string = row.at === null ? '' : `${row.kind === 'suspended' ? 'suspended' : 'opened'} ${timeOfDay(row.at)}`;
  return (
    <aside className={whole ? 'tm-page' : 'tm-det'} aria-label={`${row.app}, details`} data-testid="tm-details">
      <div className="tm-dh">
        {whole && <button ref={back} type="button" className="tm-back" aria-label="Back to all rows" onClick={onClose}><ChevronLeft aria-hidden /></button>}
        <TaskGlyph row={row} glyphs={glyphs} size={34} />
        <span className="tm-dn"><b>{row.app}</b><span>{[silentWords(row), openOf(row), since].filter((s: string): boolean => s !== '').join(' · ')}</span></span>
        {!whole && <button type="button" className="tm-act tm-only-icon" aria-label="Close details" title="Close details" onClick={onClose}><X aria-hidden /></button>}
      </div>
      {buttons.length > 0 && <div className="tm-dacts">{buttons.map((b: RowButton): JSX.Element => <ActButton key={b.id} button={b} />)}</div>}
      {whole && <HostCards row={row} onStop={onStop} />}
      {detailsOf(row).map(({ head, rows }: DetailSection): JSX.Element => (
        <section key={head} className="tm-dsec"><h3>{head}</h3><dl>{rows.map((d: DetailRow): JSX.Element => <div key={d.label} className="tm-drow"><dt>{d.label}</dt><dd data-measured={d.measured} data-long={d.words.length > 24}>{d.words}</dd>{d.source !== '' && <dd className="tm-dsrc">{d.source}</dd>}</div>)}</dl></section>
      ))}
    </aside>
  );
}
