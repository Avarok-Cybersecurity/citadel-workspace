/**
 * The icons on the ground: the file browser, the launcher, and every app that reaches the space.
 * Each is a button that opens its window on one press (a double click is not asked for: it has
 * no equal by touch or keyboard). They fill columns from the top left, as desktop icons do.
 */
import { entryKey, type DeskEntry } from '../../desk-entries';
import { DeskGlyph, DeskName } from '../../DeskGlyph';

export function DeskIcons({ entries, onOpen }: { entries: readonly DeskEntry[]; onOpen: (entry: DeskEntry) => void }): JSX.Element {
  return (
    <ul className="absolute inset-0 m-0 flex list-none flex-col flex-wrap content-start gap-[6px] overflow-hidden p-[12px]" aria-label="Desktop icons" data-testid="desk-icons">
      {entries.map((entry: DeskEntry): JSX.Element => (
        <li key={entryKey(entry)}>
          <button type="button" className="desk-icon" onClick={(): void => onOpen(entry)} aria-label={`Open ${entry.name}`} title={entry.name} data-testid="desk-icon">
            <DeskGlyph entry={entry} size={44} />
            <DeskName name={entry.name} />
          </button>
        </li>
      ))}
    </ul>
  );
}
