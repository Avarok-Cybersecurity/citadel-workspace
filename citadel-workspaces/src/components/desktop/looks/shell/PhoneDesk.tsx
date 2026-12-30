/**
 * The desktop on a phone: the launcher as an icon grid, one window at a time filling the screen
 * under a bar that names it, and a switcher along the foot for the windows that are open. The
 * same windows and the same state as from md up; a phone ignores where a window was put and how
 * large it was, and leaves both as they were. Every look is this desk on a phone; a look's
 * stylesheet is what makes it its own.
 */
import { useRef, type ReactNode, type RefObject } from 'react';
import { X } from 'lucide-react';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { Area, DeskAction, DeskState, DeskWindow } from '@/lib/desktop/window-types';
import { useMeasuredArea } from './DeskSurface';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { Launcher, type LauncherProps } from '../../Launcher';
import { LookGlyph, lookRoot, useLook } from '../look-context';
import './structure.css';

interface PhoneDeskProps {
  state: DeskState;
  /** The room a window has: the whole shell. */
  onArea: (area: Area) => void;
  dispatch: (action: DeskAction) => void;
  entryOf: (win: DeskWindow) => DeskEntry;
  launcher: LauncherProps;
  /** The workspace's mark, on the button that shows every app (DeskMark.tsx). */
  mark: ReactNode;
  content: (win: DeskWindow) => ReactNode;
}

const BAR_BUTTON: string = 'flex h-[44px] w-[44px] flex-none items-center justify-center';

/** A window put away is `hidden`, and says so with the class as well: the attribute alone loses to a display utility on the same element, and the window would lie over the launcher. */
const SHOWN: string = 'absolute inset-0 flex flex-col overflow-hidden bg-card';
const PUT_AWAY: string = 'hidden';

export function PhoneDesk({ state, onArea, dispatch, entryOf, launcher, mark, content }: PhoneDeskProps): JSX.Element {
  // The launcher is the phone's ground, so a launcher window is never shown over it.
  const windows: DeskWindow[] = state.windows.filter((w: DeskWindow): boolean => w.app.kind !== 'launcher').sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const front: DeskWindow | null = frontWindow(state.windows.filter((w: DeskWindow): boolean => w.app.kind !== 'launcher'));
  const home = (): void => windows.filter((w: DeskWindow): boolean => !w.minimised).forEach((w: DeskWindow): void => dispatch({ kind: 'minimise', id: w.id }));
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useMeasuredArea(root, onArea);
  const look: ReturnType<typeof useLook> = useLook();
  return (
    <div ref={root} {...lookRoot(look)} className="desk flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="desk-phone">
      {front !== null && (
        <header className="desk-phone-bar flex h-[48px] flex-none items-center" data-testid="desk-phone-bar">
          <button type="button" className={BAR_BUTTON} onClick={home} aria-label="All apps" title="All apps"><LookGlyph name="apps" size={20} /></button>
          <h2 className="desk-title min-w-0 flex-1 truncate text-[15px]">{entryOf(front).name}</h2>
          <button type="button" className={BAR_BUTTON} onClick={(): void => dispatch({ kind: 'close', id: front.id })} aria-label={`Close ${entryOf(front).name}`} title="Close"><X aria-hidden className="h-[20px] w-[20px]" /></button>
        </header>
      )}
      <div className="relative min-h-0 flex-1">
        <div className="desk-ground" hidden={front !== null}>
          <div className="h-full bg-card/80"><Launcher {...launcher} /></div>
        </div>
        {windows.map((win: DeskWindow): JSX.Element => (
          <section key={win.id} aria-label={entryOf(win).name} hidden={front?.id !== win.id} className={front?.id === win.id ? SHOWN : PUT_AWAY} data-testid={`desk-window-${win.id}`}>
            {content(win)}
          </section>
        ))}
      </div>
      {windows.length > 0 && (
        <nav className="desk-switcher" aria-label="Open windows" data-testid="desk-switcher">
          <button type="button" className="desk-switch" aria-pressed={front === null} onClick={home} aria-label="All apps" title="All apps">{mark}</button>
          {windows.map((win: DeskWindow): JSX.Element => (
            <button key={win.id} type="button" className="desk-switch" aria-pressed={front?.id === win.id} onClick={(): void => dispatch({ kind: 'focus', id: win.id })}>
              <DeskGlyph entry={entryOf(win)} size={20} /><span className="min-w-0 truncate">{entryOf(win).name}</span>
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
