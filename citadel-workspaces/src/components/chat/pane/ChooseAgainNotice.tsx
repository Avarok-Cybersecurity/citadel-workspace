import { Paperclip, X } from 'lucide-react';
import { CHOOSE_AGAIN } from '@/lib/chat/chosen-files';

/** After a reload that could not carry the file chosen here: it has to be chosen again. */
export function ChooseAgainNotice({ shown, onDismiss }: { shown: boolean; onDismiss: () => void }): JSX.Element {
  return (
    // Mounted empty, so that a screen reader already watches it when the text arrives.
    <div role="status" data-testid="choose-file-again">
      {shown && (
        <div className="flex items-center gap-2 border-t border-surface bg-card/60 px-4 text-sm text-foreground">
          <Paperclip className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <p className="min-w-0 flex-1 break-words py-2">{CHOOSE_AGAIN}</p>
          <button type="button" onClick={onDismiss} aria-label="Dismiss" data-testid="choose-file-again-dismiss"
            className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
