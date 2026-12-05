/**
 * The ribbon at phone width: ONE row of the most-used actions (Undo, Redo, Bold, Italic,
 * Underline, Styles) and "More", which discloses in flow, under the row, the tabs and every
 * other control (their groups folded to buttons). In flow rather than a popover, so what it
 * reveals never covers the page it formats. More only reveals, so it stays usable where the
 * person may only read: the controls it reveals say why they cannot run. Beside the tabs, where the
 * page view offers it (document-actions.ts), "Actions here" opens the document's context menu at the
 * caret: the table's, the picture's and the clipboard's commands, without a long press.
 */
import { useId, useState, type ReactNode } from 'react';
import { ListChecks, MoreHorizontal } from 'lucide-react';
import { MarkButton, QUICK_MARKS } from './FontGroup';
import { RedoButton, UndoButton } from './HomeRibbon';
import { RibbonButton } from './RibbonButton';
import { RibbonToolbar } from './RibbonToolbar';
import { StylesGallery } from './StylesGallery';
import type { OpenDocumentActions } from './document-actions';

export interface PhoneRibbonProps {
  /** The ribbon's tab list and its tabs' toolbars, shown under More. */
  readonly tabs: ReactNode;
  readonly contents: ReactNode;
  /** Opens the document's context menu at the caret; null where no page view offers one. */
  readonly documentActions: OpenDocumentActions | null;
}

export function PhoneRibbon({ tabs, contents, documentActions }: PhoneRibbonProps): JSX.Element {
  const [more, setMore] = useState<boolean>(false);
  const panel: string = useId();
  return (
    <>
      <RibbonToolbar label="Quick formatting" testId="ribbon-quick" className="flex-nowrap">
        <UndoButton />
        <RedoButton />
        {QUICK_MARKS.map((m: (typeof QUICK_MARKS)[number]): JSX.Element => <MarkButton key={m.mark} control={m} />)}
        {/* The format menu: it alone gives way, its style's name truncated, so the row never wraps. */}
        <StylesGallery className="min-w-[44px] shrink" />
        <RibbonButton testId="docs-ribbon-more" label="More controls" icon={MoreHorizontal} reads
          aria-expanded={more} aria-controls={more ? panel : undefined} onPress={(): void => setMore((open: boolean): boolean => !open)} />
      </RibbonToolbar>
      {more && (
        <div id={panel} className="mt-1" data-testid="docs-ribbon-more-panel">
          <div className="flex min-w-0 items-center gap-1">
            {tabs}
            {documentActions !== null && (
              <RibbonToolbar label="Document actions" testId="ribbon-document-actions" className="ml-auto">
                <RibbonButton testId="docs-ribbon-document-actions" label="Actions at the cursor" text="Actions" icon={ListChecks} reads onPress={documentActions} />
              </RibbonToolbar>
            )}
          </div>
          <div className="mt-1">{contents}</div>
        </div>
      )}
    </>
  );
}
