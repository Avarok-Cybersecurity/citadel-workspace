import { AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NOT_SENT } from '@/lib/chat/not-sent';

interface NotSentNoticeProps {
  /** Why the text in the composer did not go, or null when nothing is waiting to be sent again. */
  reason: string | null;
  onRetry: () => void;
}

/** Stays above the composer for as long as the unsent text does: a toast was gone before it was read. */
export function NotSentNotice({ reason, onRetry }: NotSentNoticeProps): JSX.Element {
  return (
    // Mounted empty, so that a screen reader already watches it when the text arrives.
    <div role="alert" data-testid="message-not-sent">
      {reason !== null && (
        <div className="flex items-center gap-2 border-t border-surface bg-card/60 px-4 py-2 text-sm text-foreground">
          <AlertCircle className="h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          <p className="min-w-0 flex-1 break-words"><span className="font-medium">{NOT_SENT}</span> {reason}</p>
          <Button type="button" variant="outline" size="sm" className="min-h-[44px] shrink-0" onClick={onRetry} data-testid="message-not-sent-retry">Try again</Button>
        </div>
      )}
    </div>
  );
}
