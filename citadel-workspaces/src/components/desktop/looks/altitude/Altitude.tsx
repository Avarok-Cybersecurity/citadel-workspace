/**
 * Altitude's chrome. Above: "Zoom out" and where you are, as a path from the workspace down to
 * this desktop (each step is a level of the map). Below: a dock with the menu, the open windows
 * and Tidy. Under the windows: contour lines.
 */
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { MapLevel, MapStep } from '@/lib/desktop/desk-map';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { DeskChromeProps } from '../desk-look';
import { LookGlyph } from '../look-context';
import { DeskMenu } from '../shell/DeskMenu';
import { DeskSearch } from '../shell/DeskSearch';

export function TopBar({ levels, path, depth, onDepth, clock, entries, onOpen, tools }: DeskChromeProps): JSX.Element {
  const here: MapStep | undefined = path[path.length - 1];
  // Each space on the way that the map has a level for is a way out to it; the last crumb is the way back in.
  const out: { step: MapStep; at: number }[] = path.flatMap((step: MapStep): { step: MapStep; at: number }[] => {
    const at: number = levels.findIndex((level: MapLevel): boolean => level.nodeId === step.nodeId);
    return at < 0 ? [] : [{ step, at: at + 1 }];
  });
  return (
    <header className="desk-topbar" data-testid="desk-topbar">
      <button type="button" className="desk-tool" disabled={depth >= levels.length} onClick={(): void => onDepth(depth + 1)} data-testid="desk-zoom-out" aria-keyshortcuts="Escape"><LookGlyph name="map" size={20} />Zoom out</button>
      <nav className="desk-crumbs" aria-label="Where this desktop is">
        {out.map(({ step, at }): JSX.Element => (
          <button key={step.nodeId} type="button" className="desk-crumb" aria-current={depth === at ? 'true' : undefined} title={`${step.name}: its desktops`} onClick={(): void => onDepth(at)} data-testid="desk-crumb">{step.name}</button>
        ))}
        {here !== undefined && <button type="button" className="desk-crumb" aria-current={depth === 0 ? 'true' : undefined} title={`${here.name}: your desktop`} onClick={(): void => onDepth(0)} data-testid="desk-crumb-here">{here.name} · desktop</button>}
      </nav>
      <DeskSearch entries={entries} onOpen={(entry: DeskEntry): void => { onDepth(0); onOpen(entry); }} side="bottom" />
      <div className="desk-tray" data-testid="desk-tray">
        <div data-desk-slot="tools" className="flex items-center gap-[2px]">{tools}</div>
        <time aria-label={`The time is ${clock}`}>{clock}</time>
      </div>
    </header>
  );
}

export function Dock({ state, entryOf, dispatch, mark, personName, recents, onPlace, depth }: DeskChromeProps): JSX.Element {
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  return (
    <nav className="desk-dock" aria-label="Dock" data-testid="desk-taskbar">
      <DeskMenu side="top" align="center" personName={personName} recents={recents} onPlace={onPlace}
        trigger={<button type="button" className="desk-start" data-testid="desk-start" aria-label="Open: apps and places">{mark}Open</button>} />
      <div className="desk-dock-windows" role="group" aria-label="Open windows">
        {inOrder.map((win: DeskWindow): JSX.Element => {
          const entry: DeskEntry = entryOf(win);
          return (
            <button key={win.id} type="button" className="desk-task" disabled={depth > 0} aria-pressed={state.focused === win.id && !win.minimised} title={entry.name} data-testid={`desk-task-${win.id}`} onClick={(): void => dispatch({ kind: 'switch', id: win.id })}>
              <span><DeskGlyph entry={entry} size={30} /><span className="min-w-0 truncate">{entry.name}</span></span>
            </button>
          );
        })}
      </div>
      <button type="button" className="desk-tool" disabled={depth > 0} onClick={(): void => dispatch({ kind: 'tidy' })} data-testid="desk-tidy" title="Lay the windows side by side"><LookGlyph name="tidy" size={20} />Tidy</button>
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
