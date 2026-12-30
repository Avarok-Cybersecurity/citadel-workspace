/**
 * One window: a title bar that moves it, the three controls, edges that resize it, and whatever it
 * shows. It draws what the window manager says and reports what the person did; it keeps no
 * geometry of its own.
 *
 * By keyboard the window menu does everything the pointer does: its "Move" and "Size" rows hand
 * the arrow keys to the window until Enter or Escape.
 */
import { isOwnKey } from './own-key';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { Minus, Square, Copy, X } from 'lucide-react';
import type { Edge } from '@/lib/desktop/window-geometry';
import type { WindowControl } from '@/lib/desktop/looks/look-spec';
import type { Area, DeskAction, DeskTask, DeskWindow, Rect, WindowMode } from '@/lib/desktop/window-types';
import type { DeskEntry } from '../../desk-entries';
import { DeskGlyph } from '../../DeskGlyph';
import { useLook } from '../look-context';
import { WindowMenu, type KeyMode } from './WindowMenu';
import { useWindowPointer, type WindowPointer } from './use-window-pointer';

interface DeskFrameProps {
  win: DeskWindow;
  rect: Rect;
  active: boolean;
  entry: DeskEntry;
  area: Area;
  layer: RefObject<HTMLElement>;
  dispatch: (action: DeskAction) => void;
  onSnapHint: (mode: Exclude<WindowMode, 'normal'> | null) => void;
  /** The desktop's tasks, for a look that groups by them; null for one that does not. */
  tasks: readonly DeskTask[] | null;
  children: ReactNode;
}

/** How far one arrow key moves or sizes a window. */
const KEY_STEP: number = 24;
const EDGES: readonly { edge: Edge; className: string }[] = [
  { edge: 'n', className: 'left-[10px] right-[10px] top-0 h-[6px] cursor-ns-resize' },
  { edge: 's', className: 'left-[10px] right-[10px] bottom-0 h-[6px] cursor-ns-resize' },
  { edge: 'w', className: 'top-[10px] bottom-[10px] left-0 w-[6px] cursor-ew-resize' },
  { edge: 'e', className: 'top-[10px] bottom-[10px] right-0 w-[6px] cursor-ew-resize' },
  { edge: 'nw', className: 'left-0 top-0 h-[12px] w-[12px] cursor-nwse-resize' },
  { edge: 'ne', className: 'right-0 top-0 h-[12px] w-[12px] cursor-nesw-resize' },
  { edge: 'sw', className: 'bottom-0 left-0 h-[12px] w-[12px] cursor-nesw-resize' },
  { edge: 'se', className: 'bottom-0 right-0 h-[16px] w-[16px] cursor-nwse-resize' },
];
const ARROWS: Record<string, readonly [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function DeskFrame({ win, rect, active, entry, area, layer, dispatch, onSnapHint, tasks, children }: DeskFrameProps): JSX.Element {
  const frame: RefObject<HTMLElement> = useRef<HTMLElement>(null);
  const bar: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const outline: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const pointer: WindowPointer = useWindowPointer({ win, area, layer, frame, outline, dispatch, onSnapHint });
  const [keyMode, setKeyMode] = useState<KeyMode | null>(null);
  const maximised: boolean = win.mode === 'maximised';
  const { spec } = useLook();

  // The window that gets the keyboard takes the focus, unless something in it already has it.
  useEffect((): void => {
    const el: HTMLElement | null = frame.current;
    if (active && el !== null && !el.contains(document.activeElement)) el.focus({ preventScroll: true });
  }, [active]);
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
      data-active={active}
      data-mode={win.mode}
      data-task={win.task}
      data-arrive="true"
      style={{ left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` }}
      onPointerDownCapture={(): void => { if (!active) dispatch({ kind: 'focus', id: win.id }); }}
    >
      <div
        ref={bar}
        role="toolbar"
        className="desk-titlebar"
        data-testid="desk-titlebar"
        tabIndex={keyMode === null ? undefined : 0}
        aria-label={keyMode === null ? `${entry.name} window` : `${keyMode === 'move' ? 'Moving' : 'Sizing'} ${entry.name}. Arrow keys ${keyMode}, Enter when done.`}
        onKeyDown={onBarKey}
        onBlur={(): void => setKeyMode(null)}
        onPointerDown={pointer.begin('move')}
        onPointerMove={pointer.move}
        onPointerUp={pointer.end}
        onPointerCancel={pointer.end}
        onDoubleClick={(): void => dispatch({ kind: 'toggle-maximise', id: win.id })}
      >
        <WindowMenu win={win} name={entry.name} dispatch={dispatch} onKeyMode={setKeyMode} tasks={tasks}><DeskGlyph entry={entry} size={Math.min(30, spec.tokens.titleHeight - 18)} /></WindowMenu>
        <span className="desk-title min-w-0 flex-1 truncate px-[4px]">
          {keyMode === null ? entry.name : `${entry.name}: arrow keys ${keyMode}, Enter when done`}
        </span>
        {/* Whoever else is touching this window is named here once presence can say so; until then it holds nothing. */}
        <span data-desk-slot="presence" className="flex flex-none items-center" />
        {spec.controls.map((control: WindowControl): JSX.Element => (control === 'minimise' ? (
          <button key={control} type="button" className="desk-ctl" aria-label={`Minimise ${entry.name}`} title="Minimise" onClick={(): void => dispatch({ kind: 'minimise', id: win.id })}>
            <span><Minus aria-hidden className="h-[13px] w-[13px]" /></span>
          </button>
        ) : control === 'maximise' ? (
          <button key={control} type="button" className="desk-ctl" aria-label={`${maximised ? 'Restore' : 'Maximise'} ${entry.name}`} title={maximised ? 'Restore' : 'Maximise'} onClick={(): void => dispatch({ kind: 'toggle-maximise', id: win.id })}>
            <span>{maximised ? <Copy aria-hidden className="h-[11px] w-[11px]" /> : <Square aria-hidden className="h-[11px] w-[11px]" />}</span>
          </button>
        ) : (
          <button key={control} type="button" className="desk-ctl" data-kind="close" aria-label={`Close ${entry.name}`} title="Close" onClick={(): void => dispatch({ kind: 'close', id: win.id })}>
            <span><X aria-hidden className="h-[13px] w-[13px]" /></span>
          </button>
        )))}
      </div>
      <div className="desk-body" data-testid="desk-window-body">{children}</div>
      <div ref={outline} hidden aria-hidden="true" className="desk-outline" data-testid="desk-outline" />
      {win.mode === 'normal' && EDGES.map(({ edge, className }): JSX.Element => (
        <div key={edge} aria-hidden="true" data-edge={edge} className={`absolute touch-none ${className}`} onPointerDown={pointer.begin(edge)} onPointerMove={pointer.move} onPointerUp={pointer.end} onPointerCancel={pointer.end} />
      ))}
      {spec.frame.grip && win.mode === 'normal' && <span aria-hidden="true" className="desk-grip" />}
    </section>
  );
}
