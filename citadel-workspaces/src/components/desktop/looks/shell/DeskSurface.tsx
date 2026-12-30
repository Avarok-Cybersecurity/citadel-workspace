/**
 * The desktop from md up, in any look: the ground and what stands on it, the windows over it, and
 * the look's chrome round them. It measures the room the windows have and reports it; it draws
 * the state it is given and turns F6 into "next window". Windows stay in the order they were
 * opened in the document, so bringing one forward restacks it without moving (and so reloading)
 * what it shows; and they are this component's in every look, so choosing another look restyles
 * them where they stand.
 *
 * How far out the view is (`depth`, 0 at the desk) is kept here for a look with a map; while it
 * is out, the desk takes no pointer and no keyboard.
 */
import { isOwnKey } from './own-key';
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { shownRect } from '@/lib/desktop/window-geometry';
import type { Area, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';
import type { DeskChromeProps, DeskLook, DeskShellProps } from '../desk-look';
import { lookRoot, useLook } from '../look-context';
import { DeskFrame } from './DeskFrame';
import { DeskIcons } from './DeskIcons';
import { GroundMenu } from './GroundMenu';
import './structure.css';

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

/** `inert` while `on`: nothing in the element takes the pointer, the keyboard or a reader. */
export function useInert(el: RefObject<HTMLElement>, on: boolean): void {
  useEffect((): void => { if (el.current !== null) el.current.inert = on; }, [el, on]);
}

export function DeskSurface({ shell, look }: { shell: DeskShellProps; look: DeskLook }): JSX.Element {
  const { state, area, onArea, dispatch, entryOf, entries, onOpen, onPlace, content } = shell;
  const inUse: ReturnType<typeof useLook> = useLook();
  const layer: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const beyond: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useMeasuredArea(layer, onArea);
  const [hint, setHint] = useState<Snap | null>(null);
  const [out, setOut] = useState<number>(0);
  const depth: number = look.Beyond === null ? 0 : Math.min(out, shell.levels.length);
  useInert(layer, depth > 0);
  useInert(beyond, depth === 0);
  // Escape steps back in, one level at a time. Heard on the document while the map is open: Safari does not
  // give a clicked button the keyboard, so after "Zoom out" by pointer nothing inside the desktop has it.
  useEffect((): (() => void) | undefined => {
    if (depth === 0) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent): void => {
      const over: boolean = event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]') !== null;
      if (event.key !== 'Escape' || event.defaultPrevented || over) return;
      event.preventDefault();
      setOut(depth - 1);
    };
    document.addEventListener('keydown', onEscape);
    return (): void => document.removeEventListener('keydown', onEscape);
  }, [depth]);
  const chrome: DeskChromeProps = { ...shell, depth, onDepth: setOut };
  const inOrder: DeskWindow[] = [...state.windows].sort((a: DeskWindow, b: DeskWindow): number => a.id - b.id);
  const hintRect: Rect | null = hint === null || area === null ? null : shownRect({ id: 0, app: { kind: 'launcher' }, rect: { x: 0, y: 0, w: 0, h: 0 }, mode: hint, minimised: false }, area);
  const { spec } = look;

  const onKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!isOwnKey(event) || event.key !== 'F6' || depth > 0) return;
    event.preventDefault();
    dispatch({ kind: 'cycle', back: event.shiftKey });
  };

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- F6 from whichever window has the keyboard moves it to the next: the windows are the controls, this only hears the key on its way up
    <div {...lookRoot(inUse)} className="desk relative flex h-full min-h-0 w-full flex-col overflow-hidden" data-testid="desk" data-depth={depth} onKeyDown={onKey}>
      {/* Behind everything, bars included: a look's drawing runs from edge to edge, and the bars stand on it. */}
      {look.Backdrop !== null && <look.Backdrop />}
      {look.Above !== null && <look.Above {...chrome} />}
      <div className="desk-stage relative min-h-0 flex-1 overflow-hidden">
        {look.Beyond !== null && <div ref={beyond} className="desk-beyond" data-testid="desk-beyond"><look.Beyond {...chrome} /></div>}
        <div ref={layer} className="desk-ground" data-testid="desk-ground" aria-keyshortcuts="F6">
          <GroundMenu onPlace={onPlace} dispatch={dispatch}>
            <div className="absolute inset-0" data-testid="desk-backdrop">
              {spec.backdrop.icons && <DeskIcons entries={entries} onOpen={onOpen} />}
            </div>
          </GroundMenu>
          {hintRect !== null && <div aria-hidden="true" className="desk-snap-hint" style={{ left: `${hintRect.x + 6}px`, top: `${hintRect.y + 6}px`, width: `${hintRect.w - 12}px`, height: `${hintRect.h - 12}px`, zIndex: state.windows.length }} />}
          {area !== null && inOrder.map((win: DeskWindow): JSX.Element => (
            <div key={win.id} hidden={win.minimised} style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: state.windows.indexOf(win) + 1 }}>
              <div style={{ pointerEvents: 'auto', display: 'contents' }}>
                <DeskFrame win={win} rect={shownRect(win, area)} active={state.focused === win.id} entry={entryOf(win)} area={area} layer={layer} dispatch={dispatch} onSnapHint={setHint} tasks={spec.shell === 'ledge' ? state.tasks : null}>
                  {content(win)}
                </DeskFrame>
              </div>
            </div>
          ))}
        </div>
      </div>
      {look.Below !== null && <look.Below {...chrome} />}
    </div>
  );
}
