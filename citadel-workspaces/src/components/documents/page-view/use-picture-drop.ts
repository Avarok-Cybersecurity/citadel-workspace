/**
 * Files dragged from the desktop onto the document's pages: the drop is the document's, so it
 * never reaches a chat behind it (whose own drop stages files for a message), and a picture is
 * inserted where the pointer lets go, at the caret that point would give. While the drag lasts
 * the landing is previewed with a picture placeholder (the browser hands over no bytes before
 * the drop); at the drop the preview shows the picture itself until it is in the document.
 *
 * Every file drag over the pages is claimed (default prevented and propagation stopped), as the
 * chat claims its own: left unclaimed, the browser would open the file in place of the app.
 */
import { useRef, type DragEvent } from 'react';
import type { Landing } from '@/lib/cdoc/editor/controller';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import { insertPicture } from '../ribbon/PictureControl';
import { PICTURE_TYPES } from '../ribbon/picture';
import type { RibbonEditor } from '../ribbon/editor-context';
import type { Ribbon } from '../ribbon/ribbon-context';
import { coalesced } from '@/lib/cdoc/editor/coalesced';
import { landedBox, PLACEHOLDER_SIZE, type Size } from './image-geometry';
import type { PicturePreviewState } from './PicturePreview';

export interface PictureDropOptions {
  readonly landing: (page: number, x: number, y: number) => Promise<Landing>;
  readonly locate: (target: EventTarget | null, clientX: number, clientY: number) => PagePoint | null;
  readonly showPreview: (preview: PicturePreviewState | null) => void;
  readonly ribbon: Ribbon;
  /** Why this document takes no pictures, or null. */
  readonly pictures: string | null;
  readonly onError: (error: unknown) => void;
}

export interface PictureDropHandlers {
  readonly onDragEnter: (e: DragEvent<HTMLElement>) => void;
  readonly onDragOver: (e: DragEvent<HTMLElement>) => void;
  readonly onDragLeave: (e: DragEvent<HTMLElement>) => void;
  readonly onDrop: (e: DragEvent<HTMLElement>) => void;
}

/** A drag of text or a link carries no 'Files' entry; only a file drag does. */
export function carriesFiles(types: readonly string[]): boolean {
  return types.includes('Files');
}

/**
 * Whether the files dragged are pictures this editor takes. Chromium and Firefox say each item's
 * type during the drag; Safari says none until the drop, so an unknown type is offered as one.
 */
export function offersPictures(items: readonly { readonly kind: string; readonly type: string }[]): boolean {
  const files: readonly { readonly type: string }[] = items.filter((i: { readonly kind: string }): boolean => i.kind === 'file');
  return files.length > 0 && files.every((i: { readonly type: string }): boolean => i.type === '' || PICTURE_TYPES.includes(i.type));
}

/** A thumbnail's size: the picture's own aspect inside the placeholder's box. */
export function thumbnailSize(pixels: Size): Size {
  const k: number = Math.min(PLACEHOLDER_SIZE.width / pixels.width, PLACEHOLDER_SIZE.height / pixels.height);
  return { width: Math.max(1, Math.round(pixels.width * k)), height: Math.max(1, Math.round(pixels.height * k)) };
}

async function pixelsOf(file: File): Promise<Size | null> {
  try {
    const bitmap: ImageBitmap = await createImageBitmap(file);
    const size: Size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  } catch {
    // Not a picture the browser decodes: the editor will refuse it by name; the preview stays a placeholder.
    return null;
  }
}

export function usePictureDrop(options: PictureDropOptions): PictureDropHandlers {
  const latest: { current: PictureDropOptions } = useRef<PictureDropOptions>(options);
  latest.current = options;
  // Entering and leaving fire for every child crossed: a count says whether the drag is still over the pages.
  const depth: { current: number } = useRef<number>(0);
  const over: { current: boolean } = useRef<boolean>(false);
  const preview: (point: PagePoint) => void = useRef(coalesced(async (point: PagePoint): Promise<void> => {
    const landing: Landing = await latest.current.landing(point.page, point.x, point.y);
    if (over.current) latest.current.showPreview({ page: landing.page, caret: landing.caret, box: landedBox(landing.caret, PLACEHOLDER_SIZE), src: null });
  }, (error: unknown): void => latest.current.onError(error))).current;

  const claim = (e: DragEvent<HTMLElement>): boolean => {
    if (!carriesFiles(Array.from(e.dataTransfer.types))) return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  };
  const leave = (): void => {
    depth.current = 0;
    over.current = false;
    latest.current.showPreview(null);
  };

  const drop = async (files: readonly File[], point: PagePoint): Promise<void> => {
    const { ribbon, pictures, showPreview } = latest.current;
    if (pictures !== null) {
      ribbon.explain(pictures);
      return;
    }
    const landing: Landing = await latest.current.landing(point.page, point.x, point.y);
    const first: File = files[0];
    const url: string = URL.createObjectURL(first);
    const pixels: Size | null = await pixelsOf(first);
    showPreview({ page: landing.page, caret: landing.caret, box: landedBox(landing.caret, pixels === null ? PLACEHOLDER_SIZE : thumbnailSize(pixels)), src: pixels === null ? null : url });
    try {
      await ribbon.attempt(files.length === 1 ? 'insert the picture' : 'insert the pictures', async (editor: RibbonEditor): Promise<void> => {
        await editor.execute({ name: 'setSelection', anchor: landing.at, head: landing.at });
        for (const file of files) await insertPicture(file, editor, ribbon);
      });
    } finally {
      showPreview(null);
      URL.revokeObjectURL(url);
    }
  };

  return {
    onDragEnter: (e: DragEvent<HTMLElement>): void => {
      if (!claim(e)) return;
      depth.current += 1;
      over.current = true;
    },
    onDragOver: (e: DragEvent<HTMLElement>): void => {
      if (!claim(e)) return;
      // Always a copy, so the drop arrives even when it will be refused: the member is told why.
      e.dataTransfer.dropEffect = 'copy';
      const takes: boolean = latest.current.pictures === null && offersPictures(Array.from(e.dataTransfer.items));
      const point: PagePoint | null = takes ? latest.current.locate(e.target, e.clientX, e.clientY) : null;
      if (point === null) latest.current.showPreview(null);
      else preview(point);
    },
    onDragLeave: (e: DragEvent<HTMLElement>): void => {
      if (!claim(e)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) leave();
    },
    onDrop: (e: DragEvent<HTMLElement>): void => {
      if (!claim(e)) return;
      leave();
      const files: File[] = Array.from(e.dataTransfer.files);
      const point: PagePoint | null = latest.current.locate(e.target, e.clientX, e.clientY);
      if (files.length === 0 || point === null) return;
      drop(files, point).catch(latest.current.onError);
    },
  };
}
