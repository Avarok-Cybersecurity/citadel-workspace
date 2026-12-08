/**
 * The pictures on one page as things a pointer can take: a thin border under a hovering mouse,
 * a click that selects the picture (a firmer border and a handle at each corner), a drag of the
 * picture that moves it, a drag of a corner that resizes it (Shift for a free aspect), and in
 * crop mode a handle on each edge that crops it. Pointer affordances only (hidden from assistive
 * technology, as the table borders are): the keyboard reaches a picture through the caret and
 * its context menu. The frames are read again when the page repaints or the selection changes.
 */
import { useEffect, useState } from 'react';
import type { ImageFrame } from '@/lib/cdoc/editor/controller';
import type { PtRect } from '@/lib/cdoc/editor/editor-commands';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import type { DeviceScale } from '@/lib/cdoc/paint/units';
import { isEnterCommit } from '@/lib/keyboard-commit';
import { CORNERS, croppedBox, EDGES, resizedBox, type Corner, type Edge } from './image-geometry';
import type { PicturePreviewState } from './PicturePreview';
import { useImageDrag, type ImageDrag, type ImageDragHandlers, type ImageEditor } from './use-image-drag';

export interface ImageHandlesProps {
  readonly editor: ImageEditor;
  readonly page: number;
  /** The page's repaint revision and the selection: frames are read again when either changes. */
  readonly revision: number;
  readonly selection: string;
  readonly scale: DeviceScale;
  readonly onError: (error: unknown) => void;
  /** The selected picture shows crop handles in place of its corner handles. */
  readonly cropping: boolean;
  readonly onCropEnd: () => void;
  readonly showPreview: (preview: PicturePreviewState | null) => void;
  readonly locate: (target: EventTarget | null, clientX: number, clientY: number) => PagePoint | null;
}

const CORNER_CURSOR: Record<Corner, string> = { 'top-left': 'cursor-nwse-resize', 'bottom-right': 'cursor-nwse-resize', 'top-right': 'cursor-nesw-resize', 'bottom-left': 'cursor-nesw-resize' };
const EDGE_CURSOR: Record<Edge, string> = { left: 'cursor-ew-resize', right: 'cursor-ew-resize', top: 'cursor-ns-resize', bottom: 'cursor-ns-resize' };
/** The hit area of a handle: 20px with a mouse, 32px where the pointer is a finger. */
const HANDLE: string = 'pointer-events-auto absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center [@media(pointer:coarse)]:h-8 [@media(pointer:coarse)]:w-8';

const box = (r: PtRect, css: number): { left: number; top: number; width: number; height: number } => ({ left: r.x * css, top: r.y * css, width: r.width * css, height: r.height * css });

function cornerAt(corner: Corner, r: PtRect, css: number): { left: number; top: number } {
  return { left: (corner.endsWith('right') ? r.x + r.width : r.x) * css, top: (corner.startsWith('bottom') ? r.y + r.height : r.y) * css };
}

function edgeAt(edge: Edge, r: PtRect, css: number): { left: number; top: number } {
  const x: number = edge === 'left' ? r.x : edge === 'right' ? r.x + r.width : r.x + r.width / 2;
  const y: number = edge === 'top' ? r.y : edge === 'bottom' ? r.y + r.height : r.y + r.height / 2;
  return { left: x * css, top: y * css };
}

const samePosition = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((v: number, i: number): boolean => v === b[i]);

/** The box a drag in progress shows for `frame`, or null when it is not the one dragged (a move previews where it lands instead). */
function draggedBox(drag: ImageDrag | null, frame: ImageFrame): PtRect | null {
  if (drag === null || !samePosition(drag.frame.from, frame.from)) return null;
  if (drag.kind === 'resize') return resizedBox(frame.rect, drag.size);
  if (drag.kind === 'crop') return croppedBox(frame, drag.crop);
  return null;
}

function Selected({ frame, css, cropping, handlers, onCropEnd }: { readonly frame: ImageFrame; readonly css: number; readonly cropping: boolean; readonly handlers: ImageDragHandlers; readonly onCropEnd: () => void }): JSX.Element {
  const { pressCorner, pressEdge, move, release, cancel } = handlers;
  const shown: PtRect = draggedBox(handlers.drag, frame) ?? frame.rect;
  const shared = { onPointerMove: move, onPointerUp: release, onPointerCancel: cancel, 'data-no-select': 'true' } as const;
  return (
    <>
      <div data-testid="image-selected" data-cropping={cropping ? 'true' : undefined} className="pointer-events-none absolute outline outline-2 outline-primary" style={box(shown, css)} />
      {cropping
        ? EDGES.map((edge: Edge) => (
          <div key={edge} data-testid={`image-crop-${edge}`} {...shared} onPointerDown={pressEdge(frame, edge)} className={`${HANDLE} ${EDGE_CURSOR[edge]}`} style={edgeAt(edge, shown, css)}>
            <span className={`bg-foreground ring-1 ring-background ${edge === 'left' || edge === 'right' ? 'h-4 w-1' : 'h-1 w-4'}`} />
          </div>
        ))
        : CORNERS.map((corner: Corner) => (
          <div key={corner} data-testid={`image-corner-${corner}`} {...shared} onPointerDown={pressCorner(frame, corner)} className={`${HANDLE} ${CORNER_CURSOR[corner]}`} style={cornerAt(corner, shown, css)}>
            <span className="h-2.5 w-2.5 rounded-[2px] border border-background bg-primary" />
          </div>
        ))}
      {cropping && (
        <button type="button" tabIndex={-1} data-testid="image-crop-done" data-no-select="true" onPointerDown={(e): void => e.stopPropagation()} onClick={onCropEnd}
          className="pointer-events-auto absolute min-h-[44px] rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground shadow"
          style={{ left: frame.rect.x * css, top: (frame.rect.y + frame.rect.height) * css + 8 }}>
          Done
        </button>
      )}
    </>
  );
}

export function ImageHandles(props: ImageHandlesProps): JSX.Element | null {
  const { editor, page, revision, selection, scale, onError, cropping, onCropEnd } = props;
  const [frames, setFrames] = useState<readonly ImageFrame[]>([]);
  const css: number = scale.css;
  const handlers: ImageDragHandlers = useImageDrag({ editor, css, onError, showPreview: props.showPreview, locate: props.locate });
  useEffect((): (() => void) => {
    let live: boolean = true;
    editor.imageFrames(page).then((next: readonly ImageFrame[]): void => { if (live) setFrames(next); }).catch(onError);
    return (): void => { live = false; };
  }, [editor, page, revision, selection, onError]);
  const selected: ImageFrame | undefined = frames.find((f: ImageFrame): boolean => f.selected);
  useEffect((): (() => void) | undefined => {
    if (!cropping || selected === undefined) return undefined;
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' || isEnterCommit({ key: e.key, nativeEvent: e })) { e.preventDefault(); onCropEnd(); } };
    window.addEventListener('keydown', onKey, true);
    return (): void => window.removeEventListener('keydown', onKey, true);
  }, [cropping, selected, onCropEnd]);
  if (frames.length === 0) return null;
  return (
    <div aria-hidden="true" data-testid="image-handles" className="pointer-events-none absolute inset-0">
      {frames.map((frame: ImageFrame, i: number) => (
        <div
          key={i}
          data-testid="image-frame"
          data-no-select="true"
          data-selected={frame.selected ? 'true' : undefined}
          onPointerDown={handlers.pressBody(frame)}
          onPointerMove={handlers.move}
          onPointerUp={handlers.release}
          onPointerCancel={handlers.cancel}
          className={`pointer-events-auto absolute touch-none outline-1 outline-offset-0 hover:outline hover:outline-primary/70 ${frame.selected ? 'cursor-move' : 'cursor-default'}`}
          style={box(frame.rect, css)}
        />
      ))}
      {selected !== undefined && <Selected frame={selected} css={css} cropping={cropping} handlers={handlers} onCropEnd={onCropEnd} />}
    </div>
  );
}
