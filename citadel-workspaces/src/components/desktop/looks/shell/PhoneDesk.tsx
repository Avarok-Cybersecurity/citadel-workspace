/**
 * The desktop on a phone: its icons on the same grid, four across; one window at a time filling the
 * screen under a bar that names it; and a foot that is always there, with the way to every app and
 * the windows that are open. The same windows, icons and state as from md up; a phone ignores where a
 * window was put and how large it was, and leaves both as they were. Every look is this desk on a
 * phone; a look's stylesheet is what makes it its own.
 */
import { useRef, type ReactNode, type RefObject } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { Area, DeskAction, DeskState, DeskWindow } from '@/lib/desktop/window-types';
import { DeskGround } from './DeskGround';
import { DeskPaper } from './DeskPaper';
import { useMeasuredArea } from './DeskSurface';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import type { GroundModel } from '../../ground-model';
import { lookRoot, useLook } from '../look-context';
import './structure.css';

interface PhoneDeskProps {
  state: DeskState;
  /** The room a window has: the whole shell. */
  area: Area | null;
  onArea: (area: Area) => void;
  dispatch: (action: DeskAction) => void;
  entryOf: (win: DeskWindow) => DeskEntry;
  /** What stands on the ground, and what is behind it. */
  ground: GroundModel;
  /** The workspace's mark, on the button that shows every app (DeskMark.tsx). */
  mark: ReactNode;
  /** The switches at the end of the foot (desk-ports.ts). */
  tools: ReactNode;
  content: (win: DeskWindow) => ReactNode;
}

const BAR_BUTTON: string = 'flex h-[44px] w-[44px] flex-none items-center justify-center';

/** A window put away is `hidden`, and says so with the class as well: the attribute alone loses to a display utility on the same element, and the window would lie over the icons. */
const SHOWN: string = 'absolute inset-0 flex flex-col overflow-hidden bg-card';
const PUT_AWAY: string = 'hidden';

export function PhoneDesk({ state, area, onArea, dispatch, entryOf, ground, mark, tools, content }: PhoneDeskProps): JSX.Element {
  const windows: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const front: DeskWindow | null = frontWindow(state.windows);
  const home = (): void => windows.filter((w: DeskWindow): boolean => !w.minimised).forEach((w: DeskWindow): void => dispatch({ kind: 'minimise', id: w.id }));
  const allApps = (): void => dispatch({ kind: 'open', app: { kind: 'launcher' }, reuse: true });
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useMeasuredArea(root, onArea);
  const look: ReturnType<typeof useLook> = useLook();
  return (
    <div ref={root} {...lookRoot(look)} className="desk flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="desk-phone">
      {front !== null && (
        <header className="desk-phone-bar flex h-[48px] flex-none items-center" data-testid="desk-phone-bar">
          <button type="button" className={BAR_BUTTON} onClick={home} aria-label="Show the desktop" title="Show the desktop"><ChevronLeft aria-hidden className="h-[22px] w-[22px]" /></button>
          <h2 className="desk-title min-w-0 flex-1 truncate text-[15px]">{entryOf(front).name}</h2>
          <button type="button" className={BAR_BUTTON} onClick={(): void => dispatch({ kind: 'close', id: front.id })} aria-label={`Close ${entryOf(front).name}`} title="Close"><X aria-hidden className="h-[20px] w-[20px]" /></button>
        </header>
      )}
      <div className="relative min-h-0 flex-1">
        <div className="desk-ground" hidden={front !== null}>
          <DeskPaper background={ground.background} picture={ground.picture} />
          {area !== null && <DeskGround ground={ground} phone />}
        </div>
        {windows.map((win: DeskWindow): JSX.Element => (
          <section key={win.id} aria-label={entryOf(win).name} hidden={front?.id !== win.id} className={front?.id === win.id ? SHOWN : PUT_AWAY} data-testid={`desk-window-${win.id}`}>
            {content(win)}
          </section>
        ))}
      </div>
      <nav className="desk-switcher" aria-label="Open windows" data-testid="desk-switcher">
        <div className="desk-switches">
          <button type="button" className="desk-switch" aria-pressed={front?.app.kind === 'launcher'} onClick={allApps} aria-label="All apps" title="All apps">{mark}</button>
          {/* The mark is the launcher's own way in, so it has no second one beside it. */}
          {windows.filter((w: DeskWindow): boolean => w.app.kind !== 'launcher').map((win: DeskWindow): JSX.Element => (
            <button key={win.id} type="button" className="desk-switch" aria-pressed={front?.id === win.id} onClick={(): void => dispatch({ kind: 'focus', id: win.id })}>
              <DeskGlyph entry={entryOf(win)} size={20} /><span className="min-w-0 truncate">{entryOf(win).name}</span>
            </button>
          ))}
        </div>
        <div data-desk-slot="tools" className="flex flex-none items-center pl-[4px]">{tools}</div>
      </nav>
    </div>
  );
}
