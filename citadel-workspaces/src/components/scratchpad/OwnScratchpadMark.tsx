/**
 * Your own sidebar row opens your scratchpad: said with a small plain icon, so the row stays one thin
 * line like every other.
 *
 * Not a tap target and not a tab stop: the row is one button, and this is a picture inside it, named
 * so the row reads it. Under the pointer it asks the row's one tooltip to say just this (`onPoint`);
 * on keyboard focus the tooltip says it beside your name, and a tap on the row opens the thing itself.
 */
import { NotebookPen } from 'lucide-react';
import { OWN_SCRATCHPAD } from './OwnScratchpadHint';

export function OwnScratchpadMark({ onPoint }: { onPoint: (pointed: boolean) => void }): JSX.Element {
  return (
    <span role="img" aria-label={OWN_SCRATCHPAD} data-testid="own-scratchpad-mark" onPointerEnter={() => onPoint(true)} onPointerLeave={() => onPoint(false)} className="inline-flex h-5 w-[16px] shrink-0 items-center justify-center text-muted-foreground">
      <NotebookPen className="h-[14px] w-[14px]" aria-hidden="true" />
    </span>
  );
}
