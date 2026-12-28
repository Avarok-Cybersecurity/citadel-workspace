import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import { useCopyToClipboard } from '@/hooks/use-copy-to-clipboard';
import { interactive } from '@/lib/a11y';
import { formatPreciseDateTime } from '@/lib/format-time';
import { receiptSummary } from '@/lib/chat/transport/read-receipts';
import { heldByServerLabel, NOT_DELIVERED_LABEL, SENT_LABEL, waitingForDeviceLabel } from '@/lib/chat/transport/delivery-wait';
import { recipientName, useLinkWait } from './use-link-wait';
import { MAY_NOT_HAVE_BEEN_SENT } from '@/lib/chat/unsent-copy';
import { SeenByNames } from '@/components/chat/seen-by/SeenByNames';

interface MessageStatusDetailsProps {
  message: PaneMessage;
  /** Delivery is the sender's to know: someone else's message shows no status row. */
  isOwn: boolean;
  /** A direct message still `sent` past its receipt's due time (delivery-wait.ts). */
  overdue: boolean;
}

const statusLabels: Record<PaneMessage['status'], string> = {
  pending: 'Enqueued (waiting to send)',
  sent: SENT_LABEL,
  delivered: 'Delivered to peer',
  read: 'Seen by peer',
  failed: 'Failed to send'
};

/**
 * `waitingFor` is the peer's name while the agent dials them (use-link-wait.ts), else null. A message the
 * server holds for the peer's device says so instead, from the moment the agent deposits it.
 * A channel's "read" is every member's, and its receipt says so; a direct chat's is the peer's.
 * A channel message's `sent` is the server's, and stays "Sent to server".
 */
export function messageStatusLabel(message: PaneMessage, overdue: boolean, waitingFor: string | null): string {
  if (message.receipt !== undefined && message.status === 'read') return 'Seen by everyone';
  if (message.status === 'sent') {
    if (!isDirect(message)) return 'Sent to server';
    // The agent deposited it in the peer's device mailbox: the server has it, whatever the link does.
    if (message.held_by_server === true && message.recipient_cid !== undefined) return heldByServerLabel(waitingFor ?? recipientName(message.recipient_cid));
    if (!overdue) return SENT_LABEL;
    // The agent is dialling the peer (link-wait.ts): say what the message waits for.
    return waitingFor === null ? NOT_DELIVERED_LABEL : waitingForDeviceLabel(waitingFor);
  }
  if (message.status === 'failed' && message.unconfirmed === true) return MAY_NOT_HAVE_BEEN_SENT;
  return statusLabels[message.status];
}

/** A direct chat's message names its recipient; a channel message names none. */
export function isDirect(message: PaneMessage): boolean {
  return message.recipient_cid !== undefined;
}

const statusColors: Record<PaneMessage['status'], string> = {
  pending: 'text-muted-foreground',
  sent: 'text-foreground/80',
  delivered: 'text-success-emphasis',
  read: 'text-primary-accent',
  failed: 'text-destructive'
};


function truncateCid(cid: string): string {
  if (!cid) return 'N/A';
  if (cid.length <= 16) return cid;
  return `${cid.slice(0, 10)}...${cid.slice(-4)}`;
}

function truncateId(id: string): string {
  if (!id) return 'N/A';
  if (id.length <= 8) return id;
  return id.slice(0, 8);
}

interface RowProps {
  label: string;
  value: string;
  valueClassName?: string;
  copyable?: boolean;
  fullValue?: string;
}

function Row({ label, value, valueClassName = 'text-foreground', copyable, fullValue }: RowProps): JSX.Element {
  const { copied, copy } = useCopyToClipboard();
  // The result is not needed here: a refusal is toasted by useCopyToClipboard,
  // and success shows as the control's `copied` tick.
  const handleCopy = (): void => { void copy(fullValue || value); };

  return (
    <div className="flex justify-between gap-4">
      <span className="text-muted-foreground">{label}:</span>
      <span
        className={`font-mono ${valueClassName} ${copyable ? 'cursor-pointer hover:underline' : ''}`}
        // Only interactive when it is actually copyable: giving a non-copyable
        // value role="button" and a tab stop would put it in the tab order and
        // announce it as actionable when nothing happens on activation.
        {...(copyable ? interactive(handleCopy) : {})}
        title={copyable ? `Click to copy: ${fullValue || value}` : undefined}
      >
        {copied ? 'Copied' : value}
      </span>
    </div>
  );
}

export function MessageStatusDetails({ message, isOwn, overdue }: MessageStatusDetailsProps): JSX.Element {
  const waitingFor: string | null = useLinkWait(message);
  return (
    <div className="space-y-1 text-xs min-w-[200px]">
      <div className="font-semibold text-foreground border-b border-border pb-1 mb-2">
        Message details
      </div>
      {isOwn && (
        <Row
          label="Status"
          value={messageStatusLabel(message, overdue, waitingFor)}
          valueClassName={statusColors[message.status]}
        />
      )}
      <Row
        label="Sent"
        value={formatPreciseDateTime(message.timestamp)}
      />
      <Row
        label="ID"
        value={truncateId(message.id)}
        fullValue={message.id}
        copyable
      />
      {/* A direct chat's two ends; a channel message has a sender's name and no recipient. */}
      {message.sender_cid !== undefined && (
        <Row label="From" value={truncateCid(message.sender_cid.toString())} fullValue={message.sender_cid.toString()} copyable />
      )}
      {message.recipient_cid !== undefined && (
        <Row label="To" value={truncateCid(message.recipient_cid.toString())} fullValue={message.recipient_cid.toString()} copyable />
      )}
      {message.receipt !== undefined && (
        <>
          <p className="pt-1 text-muted-foreground" data-testid="message-receipt-summary">{receiptSummary(message.receipt)}</p>
          {message.receipt.seenBy.length > 0 && (
            <SeenByNames names={message.receipt.seenBy} />
          )}
        </>
      )}
      {message.error && (
        <Row
          label="Error"
          value={message.error}
          valueClassName="text-destructive"
        />
      )}
    </div>
  );
}
