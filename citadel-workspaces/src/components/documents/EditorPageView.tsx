/**
 * The editable page view: the page column over an EditorSession, with the hidden textarea
 * that takes the keyboard, pointer selection, dirty-page repaints and the selection, caret and
 * peer overlays. The textarea is visually hidden, not display:none, so it can hold focus and
 * receive IME composition; it is the element screen readers and IMEs talk to.
 */
import { useCallback, useRef, type ReactNode, type RefObject } from 'react';
import type { EditorSession } from '@/lib/cdoc/editor/editor-session';
import type { PageRenderer } from '@/lib/cdoc/paint/page-renderer';
import { deviceScale, type DeviceScale } from '@/lib/cdoc/paint/units';
import { DocumentMenu, type DocumentMenuOptions } from './context-menu/DocumentMenu';
import { PageColumn, type PageStatus } from './page-view/PageColumn';
import { useEditorSurface, type EditorSurface, type EditorSurfaceOptions } from './page-view/use-editor-surface';
import { TableHandles } from './page-view/TableHandles';
import type { PaintAhead } from './page-view/warm-pages';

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

export function EditorPageView({ editor, renderer, zoom, dpr, onZoomChange, onPageStatus, input, paintAhead, menu }: EditorPageViewProps): JSX.Element {
  const scroller: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  const surface: EditorSurface = useEditorSurface(editor, scroller, deviceScale(zoom, dpr), input);
  const { revisionOf } = surface;
  const onError: (error: unknown) => void = input.onError;
  const decorate: (page: number, scale: DeviceScale) => ReactNode = useCallback(
    (page: number, scale: DeviceScale): ReactNode => <TableHandles editor={editor} page={page} revision={revisionOf(page)} scale={scale} onError={onError} />,
    [editor, revisionOf, onError],
  );
  return (
    <>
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
          // overlays and console noise; this field is a keyboard bridge, not the text.
          data-gramm="false"
          data-gramm_editor="false"
          data-enable-grammarly="false"
          data-testid="editor-input"
          className="sr-only"
        />
      </PageColumn>
      <DocumentMenu editor={editor} surface={surface} scroller={scroller} options={menu} onError={onError} />
    </>
  );
}
