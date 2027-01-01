/**
 * The desktop on a phone: its icons on the same grid, four across; one window at a time filling the
 * screen under a bar that names it; and a foot that is always there, with the way to every app and
 * the windows that are open. The same windows, icons and state as from md up; a phone ignores where a
 * window was put and how large it was, and leaves both as they were. Every look is this desk on a
 * phone; a look's stylesheet is what makes it its own.
 */
import { useRef, useState, type RefObject } from 'react';
import { ChevronLeft, Network, X } from 'lucide-react';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskShellProps } from '../desk-look';
import { currentIn, slotIn, type StripPlace } from '../../strip-shell';
import { WindowFaces } from '../../people/WindowFaces';
import { WindowPeopleProvider } from '../../people/window-people-context';
import { DeskNotice } from './DeskNotice';
import { DeskSlide } from './DeskSlide';
import { useBarSwipe } from './use-bar-swipe';
import './strip.css';
import { useMeasuredArea } from './DeskSurface';
import { DeskGlyph } from '../../DeskGlyph';
import { lookRoot, useLook } from '../look-context';
import './structure.css';

const BAR_BUTTON: string = 'flex h-[44px] w-[44px] flex-none items-center justify-center';

/** A window put away is `hidden`, and says so with the class as well: the attribute alone loses to a display utility on the same element, and the window would lie over the icons. */
const SHOWN: string = 'absolute inset-0 flex flex-col overflow-hidden bg-card';
const PUT_AWAY: string = 'hidden';

export function PhoneDesk({ shell }: { shell: DeskShellProps }): JSX.Element {
  const { state, area, onArea, dispatch, entryOf, mark, content, strip, notice, organisation, peopleIn } = shell;
  const [open, setOpen] = useState<boolean>(false);
  const stage: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const swipe: ReturnType<typeof useBarSwipe> = useBarSwipe(strip, stage);
  const slot: number = slotIn(strip, strip.current);
  const orgName: string = `The organisation. You are on ${currentIn(strip)?.name ?? 'your desktop'}, desktop ${slot + 1} of ${strip.desks.length}`;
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
          {area !== null && <WindowFaces key={front.id} store={peopleIn(front, strip.current)} widthPx={area.w} tools={false} active over={root} />}
          <button type="button" className={BAR_BUTTON} onClick={(): void => dispatch({ kind: 'close', id: front.id })} aria-label={`Close ${entryOf(front).name}`} title="Close"><X aria-hidden className="h-[20px] w-[20px]" /></button>
        </header>
      )}
      <div ref={stage} className="desk-stage relative min-h-0 flex-1 overflow-hidden">
        <div className="desk-ground" hidden={front !== null}>
          {strip.desks.map((d: StripPlace, i: number): JSX.Element | null => (strip.drawn.has(d.id) ? <DeskSlide key={d.id} kind="ground" desk={d.id} offset={i - slot} off={open}>{strip.ground(d.id)}</DeskSlide> : null))}
        </div>
        {windows.map((win: DeskWindow): JSX.Element => (
          <section key={win.id} aria-label={entryOf(win).name} hidden={front?.id !== win.id} className={front?.id === win.id ? SHOWN : PUT_AWAY} data-testid={`desk-window-${win.id}`}>
            <WindowPeopleProvider value={peopleIn(win, strip.current)}>{content(win, strip.current)}</WindowPeopleProvider>
          </section>
        ))}
        {open && area !== null && organisation({ area: { w: area.w, h: area.h - 60 }, hand: null, parked: null, onClose: (): void => setOpen(false), phone: true })}
        <DeskNotice notice={notice} />
      </div>
      <nav {...swipe} className="desk-switcher" aria-label="Open windows" data-testid="desk-switcher">
        <button type="button" className="desk-switch" aria-pressed={front?.app.kind === 'launcher'} onClick={allApps} aria-label="All apps" title="All apps">{mark}</button>
        <button type="button" className="desk-switch" aria-pressed={open} onClick={(): void => setOpen(!open)} aria-label={orgName} data-testid="desk-org-button"><Network aria-hidden className="h-[20px] w-[20px]" /><span aria-hidden="true">{slot + 1}/{strip.desks.length}</span></button>
        {/* The mark is the launcher's own way in, so it has no second one beside it. */}
        {windows.filter((w: DeskWindow): boolean => w.app.kind !== 'launcher').map((win: DeskWindow): JSX.Element => (
          <button key={win.id} type="button" className="desk-switch" aria-pressed={front?.id === win.id} onClick={(): void => dispatch({ kind: 'focus', id: win.id })}>
            <DeskGlyph entry={entryOf(win)} size={20} /><span className="min-w-0 truncate">{entryOf(win).name}</span>
          </button>
        ))}
      </nav>
    </div>
  );
}
