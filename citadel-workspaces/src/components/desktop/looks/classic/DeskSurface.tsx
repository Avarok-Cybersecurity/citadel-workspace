/**
 * The desktop from md up: the ground with its icons, the windows over it, and the taskbar under
 * them. It measures the room the windows have and reports it; it draws the state it is given and
 * turns F6 into "next window". Windows stay in the order they were opened in the document, so
 * bringing one forward restacks it without moving (and so reloading) what it shows.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { shownRect } from '@/lib/desktop/window-geometry';
import type { Area, DeskAction, DeskState, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskFrame } from './DeskFrame';
import { DeskIcons } from './DeskIcons';
import { Taskbar } from './Taskbar';

export interface DeskSurfaceProps {
  state: DeskState;
  /** The room the windows have; null until it has been measured, and no window is drawn before. */
  area: Area | null;
  onArea: (area: Area) => void;
  dispatch: (action: DeskAction) => void;
  entryOf: (win: DeskWindow) => DeskEntry;
  icons: readonly DeskEntry[];
  onOpen: (entry: DeskEntry) => void;
  start: ReactNode;
  clock: string;
  content: (win: DeskWindow) => ReactNode;
}

type Snap = Exclude<WindowMode, 'normal'>;

export function useMeasuredArea(layer: RefObject<HTMLDivElement>, onArea: (area: Area) => void): void {
  const report: RefObject<(area: Area) => void> = useRef(onArea);
  (report as { current: (area: Area) => void }).current = onArea;
  useEffect((): (() => void) | undefined => {
    const el: HTMLDivElement | null = layer.current;
    if (el === null) return undefined;
    const measure = (): void => report.current?.({ w: Math.floor(el.clientWidth), h: Math.floor(el.clientHeight) });
    measure();
    const observer: ResizeObserver = new ResizeObserver(measure);
    observer.observe(el);
    return (): void => observer.disconnect();
  }, [layer]);
}

export function DeskSurface({ state, area, onArea, dispatch, entryOf, icons, onOpen, start, clock, content }: DeskSurfaceProps): JSX.Element {
  const layer: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useMeasuredArea(layer, onArea);
  const [hint, setHint] = useState<Snap | null>(null);
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const hintRect: Rect | null = hint === null || area === null ? null : shownRect({ id: 0, app: { kind: 'launcher' }, rect: { x: 0, y: 0, w: 0, h: 0 }, mode: hint, minimised: false }, area);

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'F6') return;
    event.preventDefault();
    dispatch({ kind: 'cycle', back: event.shiftKey });
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- F6 from whichever window has the keyboard moves it to the next: the windows are the controls, this only hears the key on its way up
    <div data-look="classic" className="desk flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="desk" onKeyDown={onKey}>
      <div ref={layer} className="desk-ground relative min-h-0 flex-1 overflow-hidden" data-testid="desk-ground" aria-keyshortcuts="F6">
        <DeskIcons entries={icons} onOpen={onOpen} />
        {hintRect !== null && <div aria-hidden="true" className="desk-snap-hint" style={{ left: `${hintRect.x + 6}px`, top: `${hintRect.y + 6}px`, width: `${hintRect.w - 12}px`, height: `${hintRect.h - 12}px`, zIndex: state.windows.length }} />}
        {area !== null && inOrder.map((win: DeskWindow): JSX.Element => (
          <div key={win.id} hidden={win.minimised} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: state.windows.indexOf(win) + 1 }}>
            <div style={{ pointerEvents: 'auto', display: 'contents' }}>
              <DeskFrame win={win} rect={shownRect(win, area)} active={state.focused === win.id} entry={entryOf(win)} area={area} layer={layer} dispatch={dispatch} onSnapHint={setHint}>
                {content(win)}
              </DeskFrame>
            </div>
          </div>
        ))}
      </div>
      <Taskbar state={state} entryOf={entryOf} dispatch={dispatch} start={start} clock={clock} />
    </div>
  );
}
