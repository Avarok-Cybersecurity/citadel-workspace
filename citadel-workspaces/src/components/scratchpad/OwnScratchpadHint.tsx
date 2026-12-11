/**
 * Under your own name in the full member list: what pressing it opens. Written out there, since that
 * list has the room; the sidebar's thin row says it with an icon (OwnScratchpadMark).
 */
import { NotebookPen } from 'lucide-react';

/** The same words on the sidebar row's icon, its tooltip and here. */
export const OWN_SCRATCHPAD: string = 'Your scratchpad';

export function OwnScratchpadHint(): JSX.Element {
  return (
    <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground" data-testid="own-scratchpad-hint">
      <NotebookPen className="h-3 w-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 truncate">{OWN_SCRATCHPAD}</span>
    </span>
  );
}
