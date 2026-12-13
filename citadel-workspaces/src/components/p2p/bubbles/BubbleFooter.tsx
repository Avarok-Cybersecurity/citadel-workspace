/**
 * The line under your own message: when, and what became of it. Off the bubble, so it takes the
 * page's muted text and never competes with the words above it; the seen ticks are the accent.
 */
import { Check, CheckCheck, Clock, RefreshCw, XCircle } from 'lucide-react';
import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import { formatTime } from '@/components/chat/shared';
import { useContext, useId, useState } from 'react';
import { AwaitingAcceptContext, sendsWhenAcceptedCopy } from './awaiting-accept';
import { DeliveryTicksContext, reportsRecipient } from './delivery-ticks';
import { StatusPanel, StatusTick } from '@/components/shared/StatusDetails';
import { MessageStatusDetails, messageStatusLabel } from './MessageStatusDetails';
import { useDeliveryOverdue } from './use-delivery-overdue';
import { useLinkWait } from './use-link-wait';
import { seenCopy } from '@/lib/chat/transport/read-receipts';

interface BubbleFooterProps {
  /** One of your own messages; somebody else's says its time above the bubble (BubbleColumn). */
  message: PaneMessage;
  onRetry?: () => void;
}

const TICK: string = 'h-[15px] w-[15px] shrink-0';

function getMessageStatusIcon(message: PaneMessage): JSX.Element | null {
  switch (message.status) {
    case 'pending':
      return <Clock className={`${TICK} text-muted-foreground`} data-testid="message-status-pending" />;
    case 'sent':
      return <Check className={`${TICK} text-muted-foreground`} data-testid="message-status-sent" />;
    case 'delivered':
      return <CheckCheck className={`${TICK} text-muted-foreground`} data-testid="message-status-delivered" />;
    case 'read':
      return <CheckCheck className={`${TICK} text-link`} strokeWidth={2.5} data-testid="message-status-read" aria-hidden="true" />;
    case 'failed':
      return <XCircle className={`${TICK} text-destructive-emphasis`} data-testid="message-status-failed" />;
    default:
      return null;
  }
}

/** Both parties need to see that a message was revised, or an edit is indistinguishable from having misread the original. */
export function EditedMark({ message }: { message: PaneMessage }): JSX.Element | null {
  if (message.edited_at === undefined) return null;
  return (
    <span className="shrink-0 text-xs text-muted-foreground" data-testid="message-edited-marker" title={`Edited ${formatTime(message.edited_at)}`}>
      (edited)
    </span>
  );
}

export function BubbleFooter({ message, onRetry }: BubbleFooterProps): JSX.Element {
  const isFailed: boolean = message.status === 'failed';
  const ticks: boolean = useContext(DeliveryTicksContext);
  const statusIcon: JSX.Element | null = !ticks && reportsRecipient(message.status) ? null : getMessageStatusIcon(message);
  const [detailsOpen, setDetailsOpen] = useState<boolean>(false);
  const panelId: string = useId();
  const awaitingAcceptFrom: string | null = useContext(AwaitingAcceptContext);
  const overdue: boolean = useDeliveryOverdue(message);
  const waitingFor: string | null = useLinkWait(message);
  const label: string = messageStatusLabel(message, overdue, waitingFor);
  const seen: string | null = ticks ? seenCopy(message) : null;

  return (
    <>
      <div className="flex h-[18px] max-w-full items-center justify-end gap-[4px] text-xs text-muted-foreground" data-testid="message-line">
        <span data-testid="message-timestamp">{formatTime(message.timestamp)}</span>
        <EditedMark message={message} />
        {statusIcon && (
          <StatusTick label={seen !== null && !label.startsWith(seen) ? seen : label} open={detailsOpen} onToggle={() => setDetailsOpen(!detailsOpen)} panelId={panelId}>
            {statusIcon}
            {seen !== null && <span data-testid="message-seen">{seen}</span>}
          </StatusTick>
        )}
        {/* The one Retry for a failed message, whatever kind of bubble it is. The text bubbles used to
            carry a second, inline one beside "Failed to send". */}
        {isFailed && onRetry && (
          <button
            type="button"
            onClick={onRetry}
            data-testid="message-retry"
            className="ml-[4px] inline-flex min-h-[24px] items-center gap-1 rounded text-foreground underline transition-colors coarse:min-h-[44px]"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        )}
      </div>
      {detailsOpen && statusIcon && (
        <StatusPanel id={panelId}>
          <MessageStatusDetails message={message} isOwn overdue={overdue} />
        </StatusPanel>
      )}
      {message.status === 'pending' && awaitingAcceptFrom !== null && (
        <p className="text-right text-xs text-muted-foreground" data-testid="message-held-note">{sendsWhenAcceptedCopy(awaitingAcceptFrom)}</p>
      )}
      {/* Never a silent single tick: a direct message whose receipt is overdue says it has not arrived. */}
      {overdue && message.status === 'sent' && (
        <p className="text-right text-xs text-muted-foreground" data-testid="message-undelivered-note">{label}</p>
      )}
      {message.sendNote !== undefined && (
        <p className={`text-right text-xs ${message.sendNote.failed ? 'text-destructive-emphasis' : 'text-muted-foreground'}`} data-testid="message-send-note">{message.sendNote.text}</p>
      )}
      {isFailed && message.error && <p className="text-right text-xs text-destructive-emphasis">{message.error}</p>}
    </>
  );
}
