/**
 * One window: a title bar that moves it, the three controls, edges that resize it, and whatever it
 * shows. It draws what the window manager says and reports what the person did; it keeps no
 * geometry of its own.
 *
 * By keyboard the window menu does everything the pointer does: its "Move" and "Size" rows hand
 * the arrow keys to the window until Enter or Escape.
 */
import { isOwnKey } from './own-key';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { isEnterCommit } from '@/lib/keyboard-commit';
import type { Edge } from '@/lib/desktop/window-geometry';
import type { Area, DeskAction, DeskTask, DeskWindow, Rect } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { TitlebarProvider, type TitlebarRoom } from '../../titlebar-tools';
import { WindowFaces } from '../../people/WindowFaces';
import { WindowPeopleProvider } from '../../people/window-people-context';
import { barRoom, type BarRoom } from '@/lib/desktop/people/bar-room';
import type { PeopleStore } from '@/lib/desktop/people/window-people';
import { useLook } from '../look-context';
import type { KeyMode } from '@/lib/desktop/desk-actions';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import { Lock } from 'lucide-react';
import { AppWindowProvider, useWindowFace } from '../../app-window-context';
import { SaveSheet, type SaveHome } from './SaveSheet';
import type { WindowHand } from './use-window-hand';
import { useSettle } from './use-settle';
import { WindowControls } from './WindowControls';
import { WindowMenu } from './WindowMenu';
import { boxStyle, useWindowPointer, type WindowPointer } from './use-window-pointer';

interface DeskFrameProps {
  win: DeskWindow;
  rect: Rect;
  active: boolean;
  entry: DeskEntry;
  area: Area;
  layer: RefObject<HTMLElement>;
  dispatch: (action: DeskAction) => void;
  /** The desktop it is on, and the hand that may take it to another. */
  desk: string;
  hand: WindowHand;
  /** The desktop's tasks, for a look that groups by them; null for one that does not. */
  tasks: readonly DeskTask[] | null;
  /** Who else is in it. It is the window's: what it shows only reads it. */
  people: PeopleStore;
  /** What is in it, as it shares it with the desktop. */
  own: AppWindow;
  /** Where a file it makes goes. */
  saveHome: SaveHome | null;
  children: ReactNode;
}

/** How far one arrow key moves or sizes a window. */
const KEY_STEP: number = 24;
/** Sides first: a corner lies over the ends of its two. Where each stands is structure.css's. */
const EDGES: readonly Edge[] = ['n', 's', 'w', 'e', 'nw', 'ne', 'sw', 'se'];
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function DeskFrame({ win, rect, active, entry, area, layer, dispatch, desk, hand, tasks, people, own, saveHome, children }: DeskFrameProps): JSX.Element {
  const frame: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  const bar: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const pointer: WindowPointer = useWindowPointer({ win, area, layer, frame, dispatch, desk, hand });
  useSettle(frame, rect, win.mode);
  const [keyMode, setKeyMode] = useState<KeyMode | null>(null);
  // Tools its contents put in the bar, and what pressing the bar between them does.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [tools, setTools] = useState<boolean>(false);
  const { move, on } = pointer;
  const room: TitlebarRoom = useMemo((): TitlebarRoom => ({
    slot, filled: setTools, bar: { ...on, onPointerDown: move, onDoubleClick: (): void => dispatch({ kind: 'toggle-maximise', id: win.id }) },
  }), [slot, on, move, dispatch, win.id]);
  /** It fills the desktop: its name, people and buttons are in the desktop's bar (bar/DeskBar.tsx), and here only its tools are left. */
  const bare: boolean = win.mode === 'maximised';
  const { spec } = useLook();
  /** Its app named it: it is no file yet, and nobody else's. */
  const unfiled: boolean = useWindowFace(own)?.title != null;

  // The window that gets the keyboard takes the focus, unless something in it already has it; what is inside may name the part that keys are for.
  useEffect((): void => {
    const el: HTMLElement | null = frame.current;
    if (active && el !== null && !el.contains(document.activeElement)) (el.querySelector<HTMLElement>('[data-desk-focus]') ?? el).focus({ preventScroll: true });
  }, [active]);
  // The button that made it fill the desktop, or gave it back its size, is drawn in another bar then: the keyboard stays with the window.
  useEffect((): void => { if (active && document.activeElement === document.body) frame.current?.focus({ preventScroll: true }); }, [active, bare]);
  useEffect((): void => { if (keyMode !== null) bar.current?.focus(); }, [keyMode]);

  const onBarKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (keyMode === null || !isOwnKey(event)) return;
    const step: readonly [number, number] | undefined = ARROWS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const [dx, dy]: readonly [number, number] = [step[0] * KEY_STEP, step[1] * KEY_STEP];
      dispatch(keyMode === 'move' ? { kind: 'move', id: win.id, x: rect.x + dx, y: rect.y + dy } : { kind: 'resize', id: win.id, rect: { ...rect, w: rect.w + dx, h: rect.h + dy } });
    } else if (isEnterCommit(event) || event.key === 'Escape') {
      event.preventDefault();
      setKeyMode(null);
      frame.current?.querySelector<HTMLElement>('[data-desk-menu]')?.focus();
    }
  };

  return (
    <section
      ref={frame}
      role="dialog"
      aria-label={entry.name}
      tabIndex={-1}
      className="desk-window outline-none"
      data-testid={`desk-window-${win.id}`}
      data-window={win.id}
      data-active={active}
      data-mode={win.mode}
      data-task={win.task}
      data-arrive="true"
      style={boxStyle(rect)}
      onPointerDownCapture={(): void => { if (!active) dispatch({ kind: 'focus', id: win.id }); }}
    >
      <WindowMenu win={win} name={entry.name} dispatch={dispatch} onKeyMode={setKeyMode} tasks={tasks} onAsked={pointer.letGo} icon={<DeskGlyph entry={entry} size={Math.min(30, spec.tokens.titleHeight - 18)} />}>{(menu: ReactNode): JSX.Element => (
      <div
        ref={bar}
        role="toolbar"
        className="desk-titlebar"
        data-bare={bare}
        data-testid="desk-titlebar"
        tabIndex={keyMode === null ? undefined : 0}
        aria-label={keyMode === null ? `${entry.name} window` : `${keyMode === 'move' ? 'Moving' : 'Sizing'} ${entry.name}. Arrow keys ${keyMode}, Enter when done.`}
        onKeyDown={onBarKey}
        onBlur={(): void => setKeyMode(null)}
        onPointerDown={pointer.move}
        {...pointer.on}
        onDoubleClick={(): void => dispatch({ kind: 'toggle-maximise', id: win.id })}
      >
        {!bare && <div className="desk-name">
        {menu}
        <span className="desk-title min-w-0 flex-1 truncate px-[4px]">
          {keyMode === null ? entry.name : `${entry.name}: arrow keys ${keyMode}, Enter when done`}
          {unfiled && keyMode === null && <span className="desk-only-you"><Lock aria-hidden />Only you</span>}
        </span>
        </div>}
        <div ref={setSlot} data-desk-slot="tools" />
        {!bare && <span data-desk-slot="presence" className="flex flex-none items-center"><WindowFaces store={people} room={(n: number): BarRoom => barRoom({ widthPx: rect.w, tools, people: n })} active={active} over={frame} /></span>}
        {!bare && <WindowControls win={win} name={entry.name} dispatch={dispatch} />}
      </div>
      )}</WindowMenu>
      <div className="desk-body" data-testid="desk-window-body"><AppWindowProvider value={own}><WindowPeopleProvider value={people}><TitlebarProvider value={room}>{children}</TitlebarProvider></WindowPeopleProvider></AppWindowProvider><SaveSheet own={own} at={saveHome} phone={false} /></div>
      {win.mode === 'normal' && EDGES.map((edge: Edge): JSX.Element => (
        <div key={edge} aria-hidden="true" data-edge={edge} className="desk-edge" onPointerDown={pointer.resize(edge)} {...pointer.on} />
      ))}
      {spec.frame.grip && win.mode === 'normal' && <span aria-hidden="true" className="desk-grip" />}
    </section>
  );
}
