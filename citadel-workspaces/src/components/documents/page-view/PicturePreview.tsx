/**
 * Where a dragged picture would land, shown on its page while the drag lasts: the caret it would
 * be inserted at and a half-transparent box of its size there. The box shows the picture itself
 * once its bytes are known (an image moved inside the document, a file at the moment it drops),
 * and a picture placeholder while a file is still being dragged in from the desktop, whose bytes
 * the browser does not hand over before the drop. Pointer and assistive technology ignore it.
 */
import { ImageIcon } from 'lucide-react';
import type { PtRect } from '@/lib/cdoc/editor/editor-commands';
import type { DeviceScale } from '@/lib/cdoc/paint/units';

export interface PicturePreviewState {
  readonly page: number;
  /** Where the picture would be drawn, page space. */
  readonly box: PtRect;
  /** The caret it would be inserted at. */
  readonly caret: PtRect;
  /** An object URL of the picture, or null to draw a placeholder. */
  readonly src: string | null;
}

export function PicturePreview({ preview, page, scale }: { readonly preview: PicturePreviewState | null; readonly page: number; readonly scale: DeviceScale }): JSX.Element | null {
  if (preview === null || preview.page !== page) return null;
  const css: number = scale.css;
  const { box, caret, src } = preview;
  return (
    <div aria-hidden="true" data-testid="picture-preview" className="pointer-events-none absolute inset-0">
      <div
        data-testid="picture-preview-box"
        data-kind={src === null ? 'placeholder' : 'picture'}
        className="absolute flex items-center justify-center overflow-hidden rounded-sm border border-dashed border-primary bg-primary/10 opacity-60"
        style={{ left: box.x * css, top: box.y * css, width: box.width * css, height: box.height * css }}
      >
        {src === null
          ? <ImageIcon className="h-1/3 max-h-12 w-1/3 max-w-12 text-primary" />
          : <img src={src} alt="" draggable={false} className="h-full w-full object-fill" />}
      </div>
      <div
        data-testid="picture-preview-caret"
        className="absolute w-[2px] bg-primary"
        style={{ left: caret.x * css - 1, top: caret.y * css, height: Math.max(caret.height * css, 8) }}
      />
    </div>
  );
}

/** A picture's bytes as a URL an <img> can show; revoke it when the preview ends. */
export function pictureUrl(bytes: Uint8Array, mime: string): string {
  return URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
}
