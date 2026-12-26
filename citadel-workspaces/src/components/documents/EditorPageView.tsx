/**
 * The editable page view: the page column over an EditorSession, with the hidden textarea
 * that takes the keyboard, pointer selection, dirty-page repaints and the selection, caret and
 * peer overlays. The textarea is visually hidden, not display:none, so it can hold focus and
 * receive IME composition; it is the element screen readers and IMEs talk to.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { EditorState } from '@/lib/cdoc/editor/controller';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import type { EditorSession } from '@/lib/cdoc/editor/editor-session';
import type { PageRenderer } from '@/lib/cdoc/paint/page-renderer';
import { deviceScale, type DeviceScale } from '@/lib/cdoc/paint/units';
import { DocumentMenu, type DocumentMenuOptions } from './context-menu/DocumentMenu';
import { PageColumn, type PageStatus } from './page-view/PageColumn';
import { useEditorSurface, type EditorSurface, type EditorSurfaceOptions } from './page-view/use-editor-surface';
import { TableHandles } from './page-view/TableHandles';
import { ImageHandles } from './page-view/ImageHandles';
import { PicturePreview, type PicturePreviewState } from './page-view/PicturePreview';
import { usePictureDrop, type PictureDropHandlers } from './page-view/use-picture-drop';
import { useRibbon, type Ribbon } from './ribbon/ribbon-context';
import type { PaintAhead } from './page-view/warm-pages';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

export interface EditorPageViewProps {
  readonly editor: EditorSession;
  readonly renderer: PageRenderer;
  readonly zoom: number;
  readonly dpr: number;
  readonly onZoomChange: (zoom: number) => void;
  readonly onPageStatus: (status: PageStatus) => void;
  readonly input: EditorSurfaceOptions;
  readonly paintAhead: PaintAhead;
  /** What the context menu needs beyond the editor. */
  readonly menu: DocumentMenuOptions;
}

/** What identifies the selection: the image handles read their frames again when it changes. */
const selectionKey = ({ anchor, head }: Pick<EditorState, 'anchor' | 'head'>): string => `${anchor.join(',')}|${head.join(',')}`;

export function EditorPageView({ editor, renderer, zoom, dpr, onZoomChange, onPageStatus, input, paintAhead, menu }: EditorPageViewProps): JSX.Element {
  const scroller: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const surface: EditorSurface = useEditorSurface(editor, scroller, deviceScale(zoom, dpr), input);
  const ribbon: Ribbon = useRibbon();
  const { revisionOf } = surface;
  const onError: (error: unknown) => void = input.onError;
  const [preview, setPreview] = useState<PicturePreviewState | null>(null);
  // Crop mode lasts across crops (each selects the picture anew) until Done, Escape or a caret elsewhere.
  const [cropping, setCropping] = useState<boolean>(false);
  const selection: string = selectionKey(surface.state);
  const caretOnly: boolean = surface.state.anchor.join(',') === surface.state.head.join(',');
  useEffect((): void => { if (caretOnly) setCropping(false); }, [caretOnly, selection]);
  // The surface's geometry changes every render; the drags read the latest.
  const latest: { current: EditorSurface } = useRef<EditorSurface>(surface);
  latest.current = surface;
  const locate: EditorSurface['locate'] = useCallback((target: EventTarget | null, x: number, y: number): PagePoint | null => latest.current.locate(target, x, y), []);
  const endCrop: () => void = useCallback((): void => { setCropping(false); editor.focus(); }, [editor]);
  const drop: PictureDropHandlers = usePictureDrop({
    landing: (page: number, x: number, y: number) => editor.landing(page, x, y), locate, showPreview: setPreview, ribbon, pictures: menu.pictures, onError,
  });
  const decorate: (page: number, scale: DeviceScale) => ReactNode = useCallback(
    (page: number, scale: DeviceScale): ReactNode => (
      <>
        <TableHandles editor={editor} page={page} revision={revisionOf(page)} scale={scale} onError={onError} />
        <ImageHandles editor={editor} page={page} revision={revisionOf(page)} selection={selection} scale={scale} onError={onError}
          cropping={cropping} onCropEnd={endCrop} showPreview={setPreview} locate={locate} />
        <PicturePreview preview={preview} page={page} scale={scale} />
      </>
    ),
    [editor, revisionOf, onError, selection, cropping, endCrop, locate, preview],
  );
  return (
    // The pages' own drop zone, around them only: a file dropped on the document is the document's.
    <div className="contents" data-testid="document-drop-zone" {...drop}>
      <PageColumn
        renderer={renderer} sizes={surface.pageSizes} zoom={zoom} dpr={dpr} onZoomChange={onZoomChange}
        onPageStatus={onPageStatus} scroller={scroller} editing={{ ...surface, decorate }} paintAhead={paintAhead}
      >
        <textarea
          ref={surface.textarea}
          aria-label="Document text"
          aria-multiline="true"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          // Writing assistants (Grammarly and the like) attach to editable fields and inject
          // overlays and console noise; this field is a keyboard bridge, not the text, so they
          // are asked to stay out whatever the setting.
          {...WRITING_ASSISTANT_OPT_OUT}
          data-testid="editor-input"
          className="sr-only"
        />
      </PageColumn>
      <DocumentMenu editor={editor} surface={surface} scroller={scroller} options={menu} onError={onError}
        onCrop={(): void => setCropping(true)} />
    </div>
  );
}
