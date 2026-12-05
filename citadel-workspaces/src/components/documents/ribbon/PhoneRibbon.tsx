/**
 * The ribbon at phone width: ONE row of the most-used actions (Undo, Redo, Bold, Italic,
 * Underline, Styles) and "More", which discloses in flow, under the row, the tabs and every
 * other control (their groups folded to buttons). In flow rather than a popover, so what it
 * reveals never covers the page it formats. More only reveals, so it stays usable where the
 * person may only read: the controls it reveals say why they cannot run.
 */
import { useId, useState, type ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { MarkButton, QUICK_MARKS } from './FontGroup';
import { RedoButton, UndoButton } from './HomeRibbon';
import { RibbonButton } from './RibbonButton';
import { RibbonToolbar } from './RibbonToolbar';
import { StylesGallery } from './StylesGallery';

export function PhoneRibbon({ children }: { children: ReactNode }): JSX.Element {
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
      {more && <div id={panel} className="mt-1" data-testid="docs-ribbon-more-panel">{children}</div>}
    </>
  );
}
