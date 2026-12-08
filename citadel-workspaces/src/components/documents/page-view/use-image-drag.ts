/**
 * The three drags an image takes: its body moves it (to where the caret would go at the
 * pointer, previewed there with the picture itself), a corner resizes it (aspect kept unless
 * Shift is held), and in crop mode an edge crops it. Each ends in one command, so it is one
 * edit that reaches every peer and one undo step; a drag that ends where it began sends none.
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { EditorController, ImageCrop, ImageFrame, Landing } from '@/lib/cdoc/editor/controller';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import { coalesced } from '@/lib/cdoc/editor/coalesced';
import { croppedTo, landedBox, resizedTo, type Corner, type Edge, type Size } from './image-geometry';
import { pictureUrl, type PicturePreviewState } from './PicturePreview';

/** How far a press must travel, CSS px, before it is a move rather than a click. */
const MOVE_THRESHOLD_PX: number = 4;

export type ImageEditor = Pick<EditorController, 'imageFrames' | 'execute' | 'landing' | 'picture' | 'focus'>;

export type ImageDrag =
  | { readonly kind: 'move'; readonly frame: ImageFrame; readonly x: number; readonly y: number; readonly moved: boolean }
  | { readonly kind: 'resize'; readonly frame: ImageFrame; readonly corner: Corner; readonly x: number; readonly y: number; readonly size: Size }
  | { readonly kind: 'crop'; readonly frame: ImageFrame; readonly edge: Edge; readonly x: number; readonly y: number; readonly crop: ImageCrop | null };

export interface ImageDragOptions {
  readonly editor: ImageEditor;
  readonly css: number;
  readonly onError: (error: unknown) => void;
  readonly showPreview: (preview: PicturePreviewState | null) => void;
  readonly locate: (target: EventTarget | null, clientX: number, clientY: number) => PagePoint | null;
}

type Press = (e: ReactPointerEvent<HTMLElement>) => void;

export interface ImageDragHandlers {
  readonly drag: ImageDrag | null;
  readonly pressBody: (frame: ImageFrame) => Press;
  readonly pressCorner: (frame: ImageFrame, corner: Corner) => Press;
  readonly pressEdge: (frame: ImageFrame, edge: Edge) => Press;
  readonly move: Press;
  readonly release: Press;
  readonly cancel: () => void;
}

const sameCrop = (a: ImageCrop | null, b: ImageCrop | null): boolean =>
  a === null || b === null ? a === b : a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;

export function useImageDrag(options: ImageDragOptions): ImageDragHandlers {
  const { editor, css, onError, showPreview, locate } = options;
  // The preview runs after a render may have handed in new callbacks: it reads the latest.
  const latest: { current: ImageDragOptions } = useRef<ImageDragOptions>(options);
  latest.current = options;
  const [drag, setDrag] = useState<ImageDrag | null>(null);
  const current: { current: ImageDrag | null } = useRef<ImageDrag | null>(null);
  const url: { current: string | null } = useRef<string | null>(null);
  const set = (next: ImageDrag | null): void => { current.current = next; setDrag(next); };
  const end = (): void => {
    set(null);
    showPreview(null);
    if (url.current !== null) URL.revokeObjectURL(url.current);
    url.current = null;
  };
  const landingAt = (point: PagePoint): Promise<Landing> => editor.landing(point.page, point.x, point.y);
  const preview: (point: PagePoint) => void = useRef(coalesced(async (point: PagePoint): Promise<void> => {
    const d: ImageDrag | null = current.current;
    if (d?.kind !== 'move') return;
    const landing: Landing = await latest.current.editor.landing(point.page, point.x, point.y);
    // The drag may have ended while the editor answered.
    if (current.current?.kind !== 'move') return;
    latest.current.showPreview({ page: landing.page, caret: landing.caret, box: landedBox(landing.caret, d.frame), src: url.current });
  }, (error: unknown): void => latest.current.onError(error))).current;

  /** A primary-button press takes the pointer for the drag; any other press is not the handles'. */
  const begin = (e: ReactPointerEvent<HTMLElement>, next: ImageDrag): void => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    set(next);
  };

  return {
    drag,
    pressBody: (frame: ImageFrame): Press => (e: ReactPointerEvent<HTMLElement>): void => {
      if (e.button !== 0) return;
      begin(e, { kind: 'move', frame, x: e.clientX, y: e.clientY, moved: false });
      editor.focus();
      if (!frame.selected) editor.execute({ name: 'setSelection', anchor: frame.from, head: frame.to }).catch(onError);
      editor.picture(frame.contentId).then((held): void => {
        if (held !== null && current.current?.kind === 'move') url.current = pictureUrl(held.bytes, held.mime);
      }).catch(onError);
    },
    pressCorner: (frame: ImageFrame, corner: Corner): Press => (e: ReactPointerEvent<HTMLElement>): void => {
      if (e.button === 0) begin(e, { kind: 'resize', frame, corner, x: e.clientX, y: e.clientY, size: { width: frame.width, height: frame.height } });
    },
    pressEdge: (frame: ImageFrame, edge: Edge): Press => (e: ReactPointerEvent<HTMLElement>): void => {
      if (e.button === 0) begin(e, { kind: 'crop', frame, edge, x: e.clientX, y: e.clientY, crop: frame.crop });
    },
    move: (e: ReactPointerEvent<HTMLElement>): void => {
      const d: ImageDrag | null = current.current;
      if (d === null) return;
      const dx: number = (e.clientX - d.x) / css;
      const dy: number = (e.clientY - d.y) / css;
      if (d.kind === 'resize') set({ ...d, size: resizedTo(d.frame, d.corner, dx, dy, e.shiftKey) });
      else if (d.kind === 'crop') set({ ...d, crop: croppedTo(d.frame, d.edge, d.edge === 'left' || d.edge === 'right' ? dx : dy) });
      else if (d.moved || Math.hypot(e.clientX - d.x, e.clientY - d.y) >= MOVE_THRESHOLD_PX) {
        if (!d.moved) set({ ...d, moved: true });
        const point: PagePoint | null = locate(null, e.clientX, e.clientY);
        if (point !== null) preview(point);
      }
    },
    release: (e: ReactPointerEvent<HTMLElement>): void => {
      const d: ImageDrag | null = current.current;
      const point: PagePoint | null = d?.kind === 'move' && d.moved ? locate(null, e.clientX, e.clientY) : null;
      end();
      if (d === null) return;
      if (d.kind === 'resize' && (d.size.width !== d.frame.width || d.size.height !== d.frame.height)) {
        editor.execute({ name: 'setImageSize', width: d.size.width, height: d.size.height }).catch(onError);
      } else if (d.kind === 'crop' && !sameCrop(d.crop, d.frame.crop)) {
        editor.execute({ name: 'setImageCrop', crop: d.crop }).catch(onError);
      } else if (point !== null && d.kind === 'move') {
        landingAt(point).then((landing: Landing) => editor.execute({ name: 'moveImage', from: d.frame.from, to: landing.at })).catch(onError);
      }
    },
    cancel: end,
  };
}
