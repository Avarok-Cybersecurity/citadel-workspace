/**
 * The desktop on a phone: its icons on the same grid, four across; one window at a time filling the
 * screen under a bar that names it; and a foot that is always there: the person's start bar, as it is
 * on a phone (bars/parts/PhoneFoot.tsx). The same windows, icons and state as from md up; a phone ignores where a
 * window was put and how large it was, and leaves both as they were. Every look is this desk on a
 * phone; a look's stylesheet is what makes it its own.
 */
import { useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { frontWindow } from '@/lib/desktop/window-reducer';
import type { DeskWindow } from '@/lib/desktop/window-types';
import type { DeskChromeProps, DeskShellProps } from '../desk-look';
import { slotIn, type OrgSwitch, type StripPlace } from '../../strip-shell';
import { WindowPeopleProvider } from '../../people/window-people-context';
import { AppWindowProvider } from '../../app-window-context';
import { SaveSheet } from './SaveSheet';
import { BUILT_IN_BARS } from '@/lib/desktop/bars/builtin';
import type { BarSpec } from '@/lib/desktop/bars/bar-spec';
import type { StartBar } from '../../bars/start-bar';
import { useSlides } from '../../bars/parts/use-slides';
import { useBarModel } from '../../bars/use-bar-model';
import { PhoneBar } from './bar/PhoneBar';
import { DeskNotice } from './DeskNotice';
import { DeskSlide } from './DeskSlide';
import { useBarSwipe } from './use-bar-swipe';
import './strip.css';
import { useMeasuredArea } from './DeskSurface';
import { lookRoot, useLook } from '../look-context';
import './structure.css';

/** A window put away is `hidden`, and says so with the class as well: the attribute alone loses to a display utility on the same element, and the window would lie over the icons. */
const SHOWN: string = 'absolute inset-0 flex flex-col overflow-hidden bg-card';
const PUT_AWAY: string = 'hidden';

export function PhoneDesk({ shell }: { shell: DeskShellProps }): JSX.Element {
  const { state, area, onArea, dispatch, entryOf, content, strip, notice, organisation, peopleIn, windowIn, saveHome } = shell;
  const [open, setOpen] = useState<boolean>(false);
  const org: OrgSwitch = useMemo((): OrgSwitch => ({ open, set: setOpen }), [open]);
  const stage: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const swipe: ReturnType<typeof useBarSwipe> = useBarSwipe(strip, stage);
  const slot: number = slotIn(strip, strip.current);
  const windows: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const front: DeskWindow | null = frontWindow(state.windows);
  const home = (): void => windows.filter((w: DeskWindow): boolean => !w.minimised).forEach((w: DeskWindow): void => dispatch({ kind: 'minimise', id: w.id }));
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  // On a phone the bar stands under the windows, in the flow: it keeps nothing of their room. Where a bar floats or has
  // round corners the ground runs on under it (`phone.under`, structure.css), and the windows still end above it.
  useMeasuredArea(root, onArea, 0);
  const barSpec: BarSpec = shell.startBar.bar?.spec ?? BUILT_IN_BARS[shell.startBar.chosen];
  const chrome: DeskChromeProps = { ...shell, org };
  const { model, hands } = useBarModel(chrome, barSpec, true);
  useSlides(root, chrome);
  const Foot: StartBar['Foot'] | null = shell.startBar.bar?.Foot ?? null;
  const lookIn: ReturnType<typeof lookRoot> = lookRoot(useLook());
  return (
    <div ref={root} {...lookIn} className="desk flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="desk-phone" style={{ ...lookIn.style, '--desk-keep': '0px', '--desk-under': `${barSpec.phone.under}px` } as CSSProperties}>
      <PhoneBar {...shell} org={org} over={root} onHome={home} />
      <div ref={stage} className="desk-stage relative min-h-0 flex-1 overflow-hidden">
        <div className="desk-ground" hidden={front !== null}>
          {strip.desks.map((d: StripPlace, i: number): JSX.Element | null => (strip.drawn.has(d.id) ? <DeskSlide key={d.id} kind="ground" desk={d.id} offset={i - slot} off={open}>{strip.ground(d.id)}</DeskSlide> : null))}
        </div>
        {windows.map((win: DeskWindow): JSX.Element => (
          <section key={win.id} aria-label={entryOf(win).name} hidden={front?.id !== win.id} className={`desk-full ${front?.id === win.id ? SHOWN : PUT_AWAY}`} data-testid={`desk-window-${win.id}`}>
            <AppWindowProvider value={windowIn(win, strip.current)}><WindowPeopleProvider value={peopleIn(win, strip.current)}>{content(win, strip.current)}</WindowPeopleProvider></AppWindowProvider>
            <SaveSheet own={windowIn(win, strip.current)} at={saveHome(strip.current)} phone />
          </section>
        ))}
        {open && area !== null && organisation({ area: { w: area.w, h: area.h - 60 }, hand: null, parked: null, onClose: (): void => setOpen(false), phone: true })}
        <DeskNotice notice={notice} />
      </div>
      {/* A swipe along the foot goes to the next desktop, whichever bar is the foot. */}
      <div {...swipe} className="contents">{Foot !== null && <Foot shell={chrome} model={model} spec={barSpec} hands={hands} />}</div>
    </div>
  );
}
