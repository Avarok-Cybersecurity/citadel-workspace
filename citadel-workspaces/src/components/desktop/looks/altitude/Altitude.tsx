/**
 * Altitude's chrome: a dock with the menu, the open windows, the organisation and Tidy, and contour
 * lines behind everything. Its search and its clock are in the bar (looks/shell/bar).
 */
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { DeskChromeProps } from '../desk-look';
import { LookGlyph } from '../look-context';
import { SuspendedBoxes } from '../shell/suspended/SuspendedBoxes';
import { StripMarks } from '../shell/StripMarks';
import { DeskMenu } from '../shell/DeskMenu';

export function Dock({ state, entryOf, dispatch, mark, personName, recents, onPlace, strip, org, suspended, area }: DeskChromeProps): JSX.Element {
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  return (
    <nav className="desk-dock" aria-label="Dock" data-testid="desk-taskbar">
      <DeskMenu side="top" align="center" personName={personName} recents={recents} onPlace={onPlace}
        trigger={<button type="button" className="desk-start" data-testid="desk-start" aria-label="Open: apps and places">{mark}Open</button>} />
      <div className="desk-dock-windows" role="group" aria-label="Open windows">
        {inOrder.map((win: DeskWindow): JSX.Element => {
          const entry: DeskEntry = entryOf(win);
          return (
            <button key={win.id} type="button" className="desk-task" data-back={suspended.back === win.id} disabled={org.open} aria-pressed={state.focused === win.id && !win.minimised} title={entry.name} data-testid={`desk-task-${win.id}`} onClick={(): void => dispatch({ kind: 'switch', id: win.id })}>
              <span><DeskGlyph entry={entry} size={30} /><span className="min-w-0 truncate">{entry.name}</span></span>
            </button>
          );
        })}
      </div>
      <StripMarks strip={strip} org={org} />
      <button type="button" className="desk-tool" disabled={org.open} onClick={(): void => dispatch({ kind: 'tidy' })} data-testid="desk-tidy" title="Lay the windows side by side"><LookGlyph name="tidy" size={20} />Tidy</button>
      <SuspendedBoxes suspended={suspended} deskW={area?.w ?? 0} phone={false} />
    </nav>
  );
}

const RINGS: readonly number[] = [14, 26, 38, 50, 62, 74, 86, 98];
export function Contours(): JSX.Element {
  return (
    <svg aria-hidden="true" className="desk-contours" viewBox="0 0 100 100" preserveAspectRatio="none">
      {RINGS.map((r: number): JSX.Element => <ellipse key={r} cx="78" cy="112" rx={r} ry={r * 0.86} vectorEffect="non-scaling-stroke" />)}
    </svg>
  );
}
