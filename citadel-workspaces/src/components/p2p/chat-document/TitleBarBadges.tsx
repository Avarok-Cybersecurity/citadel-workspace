/**
 * What a chat document's title bar says beside its title (or the chat's tabs): who it is kept
 * live with, after the roster the chat's header moved there (`note`), and its rename where one is
 * carried. The chip gives way before the chat's tabs; inside it "shared with" gives way first, then
 * the note, each cut short with an ellipsis, never left to run on under the bar's buttons. Where
 * the bar is narrow (a phone) the tabs need its width, so these fold into one "Document details"
 * button whose popover holds the same: the words in full, and Rename.
 */
import { useState, type ReactNode } from 'react';
import { Pencil, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

const ICON_BUTTON: string = 'h-[44px] w-[44px] shrink-0 text-muted-foreground hover:text-foreground';

export interface TitleBarBadgesProps {
  readonly sharedWith: string;
  readonly note: ReactNode | null;
  /** Opens the rename dialog; null where no rename is carried. */
  readonly onRename: (() => void) | null;
  readonly title: string;
  /** Folded into the details button: the bar is narrow. */
  readonly folded: boolean;
}

export function TitleBarBadges({ sharedWith, note, onRename, title, folded }: TitleBarBadgesProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  if (folded) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className={`ml-auto ${ICON_BUTTON}`} data-testid="live-doc-details-open" aria-label="Document details" title="Document details">
            <Users className="h-[16px] w-[16px]" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" collisionPadding={16} className="flex w-auto max-w-[calc(100vw-32px)] flex-col gap-2 p-3 text-sm" aria-label="Document details">
          {note !== null && <p className="text-foreground" data-testid="live-doc-note">{note}</p>}
          <p className="text-muted-foreground" data-testid="live-doc-shared-with">{sharedWith}</p>
          {onRename !== null && (
            <Button variant="outline" className="h-[44px] justify-start gap-2" data-testid="live-doc-rename" aria-label={`Rename ${title}`}
              onClick={(): void => { setOpen(false); onRename(); }}>
              <Pencil className="h-[16px] w-[16px]" aria-hidden="true" />
              Rename
            </Button>
          )}
        </PopoverContent>
      </Popover>
    );
  }
  return (
    <>
      <span className="ml-auto inline-flex min-h-[28px] min-w-[36px] max-w-[24rem] shrink-[10000] items-center gap-[6px] rounded-full border border-border px-[10px] text-xs text-muted-foreground" title={sharedWith} data-testid="live-doc-shared-with">
        <Users className="h-[14px] w-[14px] shrink-0" aria-hidden="true" />
        {note !== null && <span className="min-w-0 truncate" data-testid="live-doc-note">{note}<span aria-hidden="true"> ·</span></span>}
        <span className="min-w-0 shrink-[100] truncate">{sharedWith}</span>
      </span>
      {onRename !== null && (
        <Button variant="ghost" size="icon" className={ICON_BUTTON} onClick={onRename} data-testid="live-doc-rename" aria-label={`Rename ${title}`} title="Rename">
          <Pencil className="h-[16px] w-[16px]" aria-hidden="true" />
        </Button>
      )}
    </>
  );
}
