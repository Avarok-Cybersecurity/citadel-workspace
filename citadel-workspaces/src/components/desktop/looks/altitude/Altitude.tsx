/**
 * Altitude's chrome. Above: "Zoom out", to the organisation, and where you are, as a path from the workspace
 * down to this desktop. Below: a dock with the menu, the open windows
 * and Tidy. Under the windows: contour lines.
 */
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { MapStep } from '@/lib/desktop/desk-map';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { DeskChromeProps } from '../desk-look';
import { LookGlyph } from '../look-context';
import { StripMarks } from '../shell/StripMarks';
import { DeskMenu } from '../shell/DeskMenu';
import { DeskSearch } from '../shell/DeskSearch';

export function TopBar({ path, org, onDesk, clock, entries, onOpen }: DeskChromeProps): JSX.Element {
  return (
    <header className="desk-topbar" data-testid="desk-topbar">
      <button type="button" className="desk-tool" aria-pressed={org.open} onClick={(): void => org.set(!org.open)} data-testid="desk-zoom-out"><LookGlyph name="map" size={20} />Zoom out</button>
      <nav className="desk-crumbs" aria-label="Where this desktop is">
        {path.map((step: MapStep, i: number): JSX.Element => (i === path.length - 1
          ? <button key={step.nodeId} type="button" className="desk-crumb" aria-current={org.open ? undefined : 'true'} title={`${step.name}: your desktop`} onClick={(): void => org.set(false)} data-testid="desk-crumb-here">{step.name} · desktop</button>
          : <button key={step.nodeId} type="button" className="desk-crumb" title={`${step.name}: go to its desktop`} onClick={(): void => { org.set(false); onDesk(step.nodeId); }} data-testid="desk-crumb">{step.name}</button>))}
      </nav>
      <DeskSearch entries={entries} onOpen={(entry: DeskEntry): void => { org.set(false); onOpen(entry); }} side="bottom" />
      <div className="desk-tray" data-testid="desk-tray">
        <div data-desk-slot="tools" className="flex items-center gap-[2px]" />
        <time aria-label={`The time is ${clock}`}>{clock}</time>
      </div>
    </header>
  );
}

export function Dock({ state, entryOf, dispatch, mark, personName, recents, onPlace, strip, org }: DeskChromeProps): JSX.Element {
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  return (
    <nav className="desk-dock" aria-label="Dock" data-testid="desk-taskbar">
      <DeskMenu side="top" align="center" personName={personName} recents={recents} onPlace={onPlace}
        trigger={<button type="button" className="desk-start" data-testid="desk-start" aria-label="Open: apps and places">{mark}Open</button>} />
      <div className="desk-dock-windows" role="group" aria-label="Open windows">
        {inOrder.map((win: DeskWindow): JSX.Element => {
          const entry: DeskEntry = entryOf(win);
          return (
            <button key={win.id} type="button" className="desk-task" disabled={org.open} aria-pressed={state.focused === win.id && !win.minimised} title={entry.name} data-testid={`desk-task-${win.id}`} onClick={(): void => dispatch({ kind: 'switch', id: win.id })}>
              <span><DeskGlyph entry={entry} size={30} /><span className="min-w-0 truncate">{entry.name}</span></span>
            </button>
          );
        })}
      </div>
      <StripMarks strip={strip} org={org} />
      <button type="button" className="desk-tool" disabled={org.open} onClick={(): void => dispatch({ kind: 'tidy' })} data-testid="desk-tidy" title="Lay the windows side by side"><LookGlyph name="tidy" size={20} />Tidy</button>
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
