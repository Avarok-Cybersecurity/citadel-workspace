/**
 * The edge between the document and the docked conversation, which a person drags to widen or
 * narrow the conversation: a window splitter (role="separator", focusable, its value the
 * conversation's width in px). Arrow keys move it 16px (left widens, the conversation being on the
 * right), Home and End take it to its narrowest and widest. The range comes from dock-geometry:
 * never under the conversation's least width, never so wide that the document drops under its own.
 *
 * It sits just inside the conversation's left border, the full height, 12px wide: no control of
 * either pane lies under it (the document's scrollbar is left of the border, the composer's first
 * control further in), so a 24px circle on it meets no other target (WCAG 2.5.8's spacing rule).
 */
import { useRef, useState, type KeyboardEvent, type MutableRefObject, type PointerEvent } from 'react';
import { clampDockWidth, keyedDockWidth, type DockWidthRange } from '@/lib/chat/doc-dock/dock-geometry';
import { cn } from '@/lib/utils';

interface DockSeparatorProps {
  /** The conversation's width as shown now (a drag's, while one is under way). */
  readonly width: number;
  readonly range: DockWidthRange;
  /** A drag moved: show this width, keep nothing yet. */
  readonly onDrag: (width: number) => void;
  /** Keep this width (a drag let go, or a key). */
  readonly onResize: (width: number) => void;
}

interface Drag {
  readonly startX: number;
  readonly startWidth: number;
  readonly last: number;
}

export function DockSeparator({ width, range, onDrag, onResize }: DockSeparatorProps): JSX.Element {
  const drag: MutableRefObject<Drag | null> = useRef<Drag | null>(null);
  const [dragging, setDragging] = useState<boolean>(false);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    drag.current = { startX: event.clientX, startWidth: width, last: width };
    setDragging(true);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const current: Drag | null = drag.current;
    if (current === null) return;
    const next: number = clampDockWidth(current.startWidth + (current.startX - event.clientX), range);
    drag.current = { ...current, last: next };
    onDrag(next);
  };
  const onPointerEnd = (): void => {
    const current: Drag | null = drag.current;
    if (current === null) return;
    drag.current = null;
    setDragging(false);
    onResize(current.last);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const next: number | null = keyedDockWidth(event.key, width, range);
    if (next === null) return;
    event.preventDefault();
    onResize(next);
  };

  // A focusable separator with a value is a widget (ARIA 1.2, the window splitter pattern), which
  // jsx-a11y's role tables still list as a non-interactive structure; axe checks the role's rules.
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize messages"
      aria-valuenow={width}
      aria-valuemin={range.min}
      aria-valuemax={range.max}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      data-testid="doc-dock-separator"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onKeyDown={onKeyDown}
      className={cn(
        'group absolute inset-y-0 left-0 z-20 w-[12px] cursor-col-resize touch-none select-none focus-visible:outline-none',
        dragging && 'is-dragging',
      )}
    >
      {/* The visible edge: the border, thickened while it is pointed at, dragged or focused. */}
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-transparent transition-colors group-hover:bg-primary/60 group-focus-visible:bg-ring group-[.is-dragging]:bg-primary" />
    </div>
  );
}
