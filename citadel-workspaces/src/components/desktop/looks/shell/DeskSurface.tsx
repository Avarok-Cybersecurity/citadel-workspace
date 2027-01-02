/**
 * The desktops from md up, in any look: each one's ground in its slot, the windows over them in one
 * layer, the bar over them and the person's start bar at their foot (it stands over the ground, which runs under it). It measures the room the windows have and reports it; it
 * draws the state it is given and turns F6 into "next window". Windows stay in the order they were first
 * drawn in the document, whatever desktop they are on, so bringing one forward, or taking it to another
 * desktop, restacks it without moving (and so reloading) what it shows; and they are this
 * component's in every look, so choosing another look restyles them where they stand.
 *
 * The organisation lies over the desktops while it is open; they then take no pointer and no keyboard.
 */
import { isOwnKey } from './own-key';
import { pressedIn } from './window-keys';
import { frontWindow } from '@/lib/desktop/window-reducer';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type MutableRefObject, type RefObject } from 'react';
import type { DrawnWindow, WindowAt } from '@/lib/desktop/desks';
import { shownRect } from '@/lib/desktop/window-geometry';
import { snapOf } from '@/lib/desktop/edge-hold';
import type { Area, DeskWindow, Rect } from '@/lib/desktop/window-types';
import type { DeskChromeProps, DeskLook, DeskShellProps } from '../desk-look';
import { lookRoot, useLook } from '../look-context';
import { slotIn, type OrgSwitch, type StripPlace } from '../../strip-shell';
import { BUILT_IN_BARS } from '@/lib/desktop/bars/builtin';
import type { BarSpec } from '@/lib/desktop/bars/bar-spec';
import type { StartBar } from '../../bars/start-bar';
import { useSlides } from '../../bars/parts/use-slides';
import { useBarModel } from '../../bars/use-bar-model';
import { DeskBar } from './bar/DeskBar';
import { DeskFrame } from './DeskFrame';
import { DeskNotice } from './DeskNotice';
import { DeskSlide } from './DeskSlide';
import { EdgeLedge } from './EdgeLedge';
import { useStripInput } from './use-strip-input';
import { useWindowHand, type WindowHand } from './use-window-hand';
import './structure.css';
import './strip.css';

/** `keep`: what of the layer's foot a bar standing over it takes; the windows' room ends above it. */
export function useMeasuredArea(layer: RefObject<HTMLDivElement>, onArea: (area: Area) => void, keep: number): void {
  const report: RefObject<(area: Area) => void> = useRef(onArea);
  (report as { current: (area: Area) => void }).current = onArea;
  useEffect((): (() => void) | undefined => {
    const el: HTMLDivElement | null = layer.current;
    if (el === null) return undefined;
    const measure = (): void => report.current?.({ w: Math.floor(el.clientWidth), h: Math.max(0, Math.floor(el.clientHeight) - keep) });
    measure();
    const observer: ResizeObserver = new ResizeObserver(measure);
    observer.observe(el);
    return (): void => observer.disconnect();
  }, [layer, keep]);
}
export function useInert(el: RefObject<HTMLElement>, on: boolean): void {
  useEffect((): void => { if (el.current !== null) el.current.inert = on; }, [el, on]);
}

interface Newcomer { readonly id: string; readonly from: 'left' | 'right'; /** The windows drawn before it: one of them that is on it now came along, and stays where it is. */ readonly before: ReadonlySet<string> }
interface Drawn { readonly current: string; readonly known: boolean; readonly drawn: ReadonlySet<string>; readonly keys: string }
const drawnNow = (strip: DeskShellProps['strip']): Drawn => ({ current: strip.current, known: strip.desks.length > 0, drawn: strip.drawn, keys: strip.windows.map((w: DrawnWindow): string => w.key).join('\n') });
/** The desktop gone to that was not drawn a moment ago, and where it comes from: one that was drawn slides, this one has nowhere to slide from. */
function useNewcomer(strip: DeskShellProps['strip']): Newcomer | null {
  const now: Drawn = drawnNow(strip);
  const [seen, setSeen] = useState<{ readonly last: Drawn; readonly newcomer: Newcomer | null }>({ last: now, newcomer: null });
  const { last, newcomer }: typeof seen = seen;
  if (last.current === now.current && last.known === now.known && last.drawn === now.drawn && last.keys === now.keys) return newcomer;
  const came: Newcomer | null = last.current === now.current ? newcomer : !last.known || last.drawn.has(now.current) ? null
    : { id: now.current, from: slotIn(strip, now.current) < slotIn(strip, last.current) ? 'left' : 'right', before: new Set(last.keys.split('\n')) };
  setSeen({ last: now, newcomer: came });
  return came;
}

export function DeskSurface({ shell, look }: { shell: DeskShellProps; look: DeskLook }): JSX.Element {
  const { state, area, onArea, dispatch, entryOf, content, strip, notice, organisation, peopleIn, windowIn, saveHome } = shell;
  const inUse: ReturnType<typeof useLook> = useLook();
  const layer: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const root: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<boolean>(false);
  /** The front window, set aside while a place is chosen for it by key. */
  const [parked, setParked] = useState<WindowAt | null>(null);
  const org: OrgSwitch = useMemo((): OrgSwitch => ({ open, set: (to: boolean): void => { setOpen(to); setParked(null); } }), [open]);
  const hand: WindowHand = useWindowHand(strip, open, useCallback((): void => setOpen(true), []));
  useStripInput(layer, { strip, org, state, dispatch, area, undo: notice.now?.undo ?? null, onPark: (): void => { setOpen(true); setParked(strip.front); } });
  const stageBox: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState<number | null>(null);
  const newcomer: ReturnType<typeof useNewcomer> = useNewcomer(strip);
  const slot: number = slotIn(strip, strip.current);
  // A desktop with no window has nothing to give the keyboard to: the desktop itself takes it, so its keys go on.
  const emptyOn: string | null = state.focused === null ? strip.current : null;
  useEffect((): void => { if (emptyOn !== null && !open && document.activeElement === document.body) root.current?.focus({ preventScroll: true }); }, [emptyOn, open]);

  const order: MutableRefObject<Map<string, number>> = useRef<Map<string, number>>(new Map());
  strip.windows.forEach((w: DrawnWindow): void => { if (!order.current.has(w.key)) order.current.set(w.key, order.current.size); });
  const windows: DrawnWindow[] = [...strip.windows].sort((a: DrawnWindow, b: DrawnWindow): number => (order.current.get(a.key) ?? 0) - (order.current.get(b.key) ?? 0));
  const chrome: DeskChromeProps = { ...shell, org };
  // The bar that has arrived is the one drawn, so it is the one measured; until it has, the chosen one's room is kept.
  const barSpec: BarSpec = shell.startBar.bar?.spec ?? BUILT_IN_BARS[shell.startBar.chosen];
  const { model, hands } = useBarModel(chrome, barSpec, false);
  useMeasuredArea(layer, onArea, model.keep);
  useSlides(root, chrome);
  const Bar: StartBar['Bar'] | null = shell.startBar.bar?.Bar ?? null;
  const lookIn: ReturnType<typeof lookRoot> = lookRoot(inUse);
  const { stage } = hand;
  const hint: Rect | null = stage === null || area === null ? null : shownRect({ id: 0, app: { kind: 'launcher' }, rect: { x: 0, y: 0, w: 0, h: 0 }, mode: snapOf(stage.zone), minimised: false }, area);

  /** The bar follows what was pressed last: the window that was in front when the ground was, or a window again. */
  const onPress = (event: PointerEvent<HTMLDivElement>): void => {
    const on: EventTarget = event.target;
    if (on instanceof Element) setLeft(on.closest('.desk-window') === null && on.closest('.desk-room') !== null ? state.focused : null);
  };
  const atDesk: boolean = left !== null && left === state.focused;

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!isOwnKey(event) || open) return;
    const front: DeskWindow | null = frontWindow(state.windows);
    if (front !== null && !event.defaultPrevented && !event.nativeEvent.isComposing && pressedIn(windowIn(front, strip.current), event)) { event.preventDefault(); return; }
    if (event.key !== 'F6') return;
    event.preventDefault();
    dispatch({ kind: 'cycle', back: event.shiftKey });
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- F6 from whichever window has the keyboard moves it to the next: the windows are the controls, this only hears the key on its way up
    <div {...lookIn} ref={root} tabIndex={-1} className="desk relative flex h-full min-h-0 w-full flex-col overflow-hidden outline-none" data-testid="desk" style={{ ...lookIn.style, '--desk-keep': `${model.keep}px`, '--desk-under': '0px' } as CSSProperties} onKeyDown={onKey}>
      {/* Behind everything, bars included: a look's drawing runs from edge to edge, and the bars stand on it. */}
      {look.Backdrop !== null && <look.Backdrop />}
      <DeskBar {...chrome} atDesk={atDesk} over={stageBox} />
      <div ref={stageBox} className="desk-stage relative min-h-0 flex-1 overflow-hidden">
        <div ref={layer} className="desk-ground" data-testid="desk-ground" data-org={open} aria-keyshortcuts="F6" onPointerDownCapture={onPress}>
          {strip.desks.map((d: StripPlace, i: number): JSX.Element | null => (strip.drawn.has(d.id) ? (
            <DeskSlide key={d.id} kind="ground" desk={d.id} offset={i - slot} off={open} z={0} enter={newcomer?.id === d.id ? newcomer.from : null}>
              {strip.ground(d.id)}
            </DeskSlide>
          ) : null))}
          {hint !== null && <div aria-hidden="true" className="desk-snap-hint" data-filling={stage?.filling} style={{ left: `${hint.x + 6}px`, top: `${hint.y + 6}px`, width: `${hint.w - 12}px`, height: `${hint.h - 12}px`, zIndex: state.windows.length }} />}
          {area !== null && windows.map(({ key, desk, slot: at, win, z }: DrawnWindow): JSX.Element => {
            const held: boolean = hand.held?.desk === desk && hand.held.id === win.id;
            return (
              <DeskSlide key={key} kind="window" desk={desk} offset={at - slot} off={open} held={held} z={z + 1} hidden={win.minimised} enter={newcomer?.id === desk && !newcomer.before.has(key) ? newcomer.from : null}>
                <DeskFrame win={win} rect={shownRect(win, area)} active={desk === strip.current && !open && state.focused === win.id} entry={entryOf(win, desk)} area={area} layer={layer} dispatch={strip.dispatchOn(desk)} hand={hand} desk={desk} tasks={desk === strip.current ? state.tasks : null} people={peopleIn(win, desk)} own={windowIn(win, desk)} saveHome={saveHome(desk)}>
                  {content(win, desk)}
                </DeskFrame>
              </DeskSlide>
            );
          })}
          {stage?.filling === true && area !== null && <EdgeLedge zone={stage.zone} area={area} strip={strip} />}
          {open && area !== null && organisation({ area, hand, parked, onClose: (): void => org.set(false), phone: false })}
          <DeskNotice notice={notice} />
        </div>
      </div>
      {Bar !== null && <Bar shell={chrome} model={model} spec={barSpec} hands={hands} />}
    </div>
  );
}
