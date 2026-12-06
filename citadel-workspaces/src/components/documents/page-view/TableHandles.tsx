/**
 * The column and row borders of the tables on one page, as handles a pointer drags: the resize
 * cursor over a border, a line where it will land while dragged, and one SetColumnWidths or
 * SetRowHeight on release, so a resize is one edit that reaches every peer. They are pointer
 * affordances only (hidden from assistive technology); the keyboard resizes through the
 * context menu's Column width and Row height. Where there is no hover (touch) the lines show
 * faintly at rest, so a finger can find them; with a mouse they show under it. The frames are
 * fetched again whenever the page repaints, so a peer's resize moves the handles too.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditorController, TableFrame } from '@/lib/cdoc/editor/controller';
import type { DeviceScale } from '@/lib/cdoc/paint/units';
import { bordersOf, resizeCommand, type TableBorder } from './table-borders';

/** How far either side of a border a press still takes it, CSS px. */
const GRAB_PX: number = 6;

export interface TableHandlesProps {
  readonly editor: Pick<EditorController, 'tableFrames' | 'execute'>;
  readonly page: number;
  /** The page's repaint revision: frames are read again when it changes. */
  readonly revision: number;
  readonly scale: DeviceScale;
  readonly onError: (error: unknown) => void;
}

interface Drag {
  readonly frame: number;
  readonly border: TableBorder;
  readonly start: number;
  readonly delta: number;
}

export function TableHandles({ editor, page, revision, scale, onError }: TableHandlesProps): JSX.Element | null {
  const [frames, setFrames] = useState<readonly TableFrame[]>([]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef: { current: Drag | null } = useRef<Drag | null>(null);
  dragRef.current = drag;
  useEffect((): (() => void) => {
    let live: boolean = true;
    editor.tableFrames(page).then((next: readonly TableFrame[]): void => { if (live) setFrames(next); }).catch(onError);
    return (): void => { live = false; };
  }, [editor, page, revision, onError]);
  if (frames.length === 0) return null;
  const css: number = scale.css;
  const press = (frame: number, border: TableBorder): ((e: ReactPointerEvent<HTMLDivElement>) => void) => (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ frame, border, start: border.kind === 'column' ? e.clientX : e.clientY, delta: 0 });
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d: Drag | null = dragRef.current;
    if (d === null) return;
    setDrag({ ...d, delta: ((d.border.kind === 'column' ? e.clientX : e.clientY) - d.start) / css });
  };
  const release = (): void => {
    const d: Drag | null = dragRef.current;
    setDrag(null);
    if (d === null || Math.abs(d.delta) < 1) return;
    editor.execute(resizeCommand(frames[d.frame], d.border, d.delta)).catch(onError);
  };
  return (
    <div aria-hidden="true" data-testid="table-handles" className="pointer-events-none absolute inset-0">
      {frames.flatMap((frame: TableFrame, f: number) => bordersOf(frame).map((border: TableBorder) => {
        const column: boolean = border.kind === 'column';
        const held: Drag | null = drag !== null && drag.frame === f && drag.border.kind === border.kind && drag.border.index === border.index ? drag : null;
        const dragging: boolean = held !== null;
        const at: number = (border.at + (held?.delta ?? 0)) * css;
        const along: number = border.from * css;
        const length: number = (border.to - border.from) * css;
        return (
          <div
            key={`${f}:${border.kind}:${border.index}`}
            data-no-select="true"
            data-testid={`table-border-${border.kind}`}
            data-table={f}
            data-index={border.index}
            onPointerDown={press(f, border)}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={(): void => setDrag(null)}
            className={`group pointer-events-auto absolute flex touch-none justify-center ${column ? 'cursor-col-resize flex-row' : 'cursor-row-resize flex-col'}`}
            style={column
              ? { left: at - GRAB_PX, top: along, width: 2 * GRAB_PX, height: length }
              : { top: at - GRAB_PX, left: along, height: 2 * GRAB_PX, width: length }}
          >
            <span className={`bg-primary opacity-40 [@media(hover:hover)]:opacity-0 group-hover:opacity-60 ${dragging ? '!opacity-100' : ''} ${column ? 'h-full w-[2px]' : 'h-[2px] w-full'}`} />
          </div>
        );
      }))}
    </div>
  );
}
