/**
 * The page view's context menu, wired: where it opens (use-menu-triggers.ts), what it shows
 * (menu-items.ts, for the context at that point), what a choice does (menu-actions.ts) and the
 * forms it opens (MenuDialogs.tsx). A right click outside the selection first puts the caret
 * there, as a word processor does; inside it, the selection stays for Cut or Copy.
 */
import { useMemo, useRef, useState, type ChangeEvent, type MutableRefObject, type RefObject } from 'react';
import type { EditorContext, ImageAtSelection, PageRect } from '@/lib/cdoc/editor/controller';
import type { EditorSession } from '@/lib/cdoc/editor/editor-session';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import { PICTURE_TYPES } from '../ribbon/picture';
import { insertPicture } from '../ribbon/PictureControl';
import type { RibbonEditor } from '../ribbon/editor-context';
import { useRibbon, type Ribbon } from '../ribbon/ribbon-context';
import { useOfferDocumentActions } from '../ribbon/document-actions';
import type { EditorSurface } from '../page-view/use-editor-surface';
import { DocsContextMenu, type MenuPoint } from './DocsContextMenu';
import { chooseMenuItem, selectImage } from './menu-actions';
import { MenuDialogs, type OpenDialog } from './MenuDialogs';
import { menuSections, type MenuSection } from './menu-items';
import { useMenuTriggers, type MenuTriggers } from './use-menu-triggers';

export interface DocumentMenuOptions {
  /** Who a comment is signed by, or null while that is not known. */
  readonly commentAuthor: string | null;
  /** Why this document takes no pictures, or null. */
  readonly pictures: string | null;
}

export interface DocumentMenuProps {
  readonly editor: EditorSession;
  readonly surface: EditorSurface;
  readonly scroller: RefObject<HTMLDivElement>;
  readonly options: DocumentMenuOptions;
  readonly onError: (error: unknown) => void;
  /** Crop mode for the picture just selected. */
  readonly onCrop: () => void;
}

interface Opened {
  readonly at: MenuPoint;
  readonly context: EditorContext;
}

function inside(rects: readonly PageRect[], p: PagePoint): boolean {
  return rects.some(({ page, rect }: PageRect): boolean => page === p.page && p.x >= rect.x && p.x <= rect.x + rect.width && p.y >= rect.y && p.y <= rect.y + rect.height);
}

export function DocumentMenu({ editor, surface, scroller, options, onError, onCrop }: DocumentMenuProps): JSX.Element {
  const ribbon: Ribbon = useRibbon();
  const [opened, setOpened] = useState<Opened | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  // Each opening is a menu of its own: one opened while the last is still animating out would
  // otherwise reuse it, and a reused menu never takes focus, so its keys went to the document.
  const [openings, setOpenings] = useState<number>(0);
  const replacing: MutableRefObject<ImageAtSelection | null> = useRef<ImageAtSelection | null>(null);
  // A form chosen from the menu takes focus as the menu goes; anything else hands it to the document.
  const formNext: MutableRefObject<boolean> = useRef<boolean>(false);
  // Radix reports a close more than once (the choice, then focus leaving for a form): only the
  // first closes, or each would hand focus back and fight the form for it.
  const isOpen: MutableRefObject<boolean> = useRef<boolean>(false);
  isOpen.current = opened !== null;
  const file: RefObject<HTMLInputElement> = useRef<HTMLInputElement>(null);
  // The surface's geometry changes every render; the triggers stay attached and read the latest.
  const latest: MutableRefObject<EditorSurface> = useRef<EditorSurface>(surface);
  latest.current = surface;

  const triggers: MenuTriggers = useMemo((): MenuTriggers => {
    // The engine is asked what is at the point before the menu opens: an Escape meanwhile withdraws it.
    let asked: number = 0;
    const show = async (at: MenuPoint, request: number): Promise<void> => {
      const context: EditorContext = await editor.context();
      if (request !== asked) return;
      setOpenings((n: number): number => n + 1);
      setOpened({ at, context });
    };
    return {
      atPointer: (at: MenuPoint, target: EventTarget | null): void => {
        const request: number = ++asked;
        const point: PagePoint | null = latest.current.locate(target, at.x, at.y);
        const placed: Promise<unknown> = point === null || inside(editor.state.selectionRects, point)
          ? Promise.resolve()
          : editor.selectAt(point.page, point.x, point.y, { kind: 'caret' });
        placed.then((): Promise<void> => show(at, request)).catch(onError);
      },
      atCaret: (): void => {
        const caret: PageRect | null = editor.state.caret;
        const below: MenuPoint | null = caret === null ? null : latest.current.clientOf({ page: caret.page, x: caret.rect.x, y: caret.rect.y + caret.rect.height });
        const box: DOMRect | undefined = scroller.current?.getBoundingClientRect();
        show(below ?? { x: box?.left ?? 0, y: box?.top ?? 0 }, ++asked).catch(onError);
      },
      // Answered but not drawn yet, it is taken back too.
      withdraw: (): void => { asked += 1; setOpened(null); },
      now: (): number => performance.now(),
      delay: (ms: number, task: () => void): (() => void) => {
        const id: number = window.setTimeout(task, ms);
        return (): void => window.clearTimeout(id);
      },
    };
  }, [editor, scroller, onError]);
  useMenuTriggers(scroller, surface.textarea, triggers);
  // The phone ribbon's More opens this same menu at the caret (document-actions.ts).
  useOfferDocumentActions(triggers.atCaret);

  const sections: readonly MenuSection[] = opened === null ? [] : menuSections({
    context: opened.context,
    selection: ribbon.selection ?? editor.state.selectionText,
    editReason: ribbon.disabledReason,
    readReason: ribbon.readReason,
    clipboard: ribbon.environment.clipboard,
    commentAuthor: options.commentAuthor,
    pictures: options.pictures,
  });
  return (
    <>
      <DocsContextMenu key={openings} at={opened?.at ?? null} sections={sections} environment={ribbon.environment}
        onClose={(): void => {
          if (!isOpen.current) return;
          isOpen.current = false;
          setOpened(null);
          if (!formNext.current) ribbon.returnFocus();
          formNext.current = false;
        }}
        onChoose={(item: MenuSection['items'][number]): void => {
          if (opened === null) return;
          const context: EditorContext = opened.context;
          chooseMenuItem(item, context, ribbon, {
            openDialog: (d: OpenDialog['dialog']): void => {
              formNext.current = true;
              setDialog({ dialog: d, context });
            },
            pickPicture: (image: ImageAtSelection): void => { replacing.current = image; file.current?.click(); },
            cropPicture: onCrop,
          });
        }} />
      <MenuDialogs open={dialog} commentAuthor={options.commentAuthor} onClose={(): void => setDialog(null)} />
      <input ref={file} type="file" accept={PICTURE_TYPES.join(',')} hidden data-testid="docs-menu-picture-file" aria-label="Replacement picture"
        onChange={(e: ChangeEvent<HTMLInputElement>): void => {
          const picked: File | undefined = e.target.files?.[0];
          const image: ImageAtSelection | null = replacing.current;
          e.target.value = '';
          replacing.current = null;
          if (picked === undefined || image === null) return;
          void ribbon.attempt('replace the picture', async (current: RibbonEditor): Promise<void> => {
            await selectImage(current, image);
            await insertPicture(picked, current, ribbon);
          });
        }} />
    </>
  );
}
