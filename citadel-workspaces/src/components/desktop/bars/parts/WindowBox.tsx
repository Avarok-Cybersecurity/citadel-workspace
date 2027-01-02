/**
 * A window in a bar: its app's plate, its name where the bar gives it one, a dot while it asks
 * for the person, and a light on the bar's edge that says how it stands (wide and bright in
 * front, short behind, a point when put away). Pressing it is what it always was: the window
 * comes forward, or goes away if it was in front. Its name is also said above it on pointing,
 * on keyboard focus and after a touch, so a plate alone never hides which window it is.
 */
import { windowWords, type BarWindow } from '@/lib/desktop/bars/bar-state';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { useSaid, type Said } from './use-said';
import { slideMark } from './use-slides';

export interface WindowBoxProps {
  window: BarWindow;
  entry: DeskEntry;
  named: boolean;
  off: boolean;
  plate: number;
  onPress: (id: number) => void;
}

export function WindowBox({ window: win, entry, named, off, plate, onPress }: WindowBoxProps): JSX.Element {
  const said: Said = useSaid();
  return (
    <button type="button" className="sb-win" {...said} data-standing={win.standing} data-named={named} {...slideMark('window', [win.id])} disabled={off} aria-pressed={win.standing === 'front'} aria-label={windowWords(win)}
      data-testid={`desk-task-${win.id}`} onClick={(): void => onPress(win.id)}>
      <DeskGlyph entry={entry} size={plate} />
      {named && <span className="sb-win-name">{win.name}</span>}
      {win.standing === 'asking' && <i className="sb-dot" aria-hidden="true"><b /></i>}
      <i className="sb-light" aria-hidden="true"><s data-standing={win.standing} /></i>
      <span className="sb-tip" aria-hidden="true">{win.name}</span>
    </button>
  );
}
