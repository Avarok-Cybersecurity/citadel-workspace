/**
 * "New messages": the line above the first message that was unread when the chat opened.
 *
 * A separator with its own name, so a screen reader moving through the log hears where the
 * unread part begins; the rule either side is decoration.
 */
export function UnreadDivider(): JSX.Element {
  return (
    <div role="separator" aria-label="New messages" data-testid="unread-divider" className="flex items-center gap-3 py-1">
      <span aria-hidden="true" className="h-px flex-1 bg-primary-accent/60" />
      <span aria-hidden="true" className="text-xs font-medium text-primary-accent">New messages</span>
      <span aria-hidden="true" className="h-px flex-1 bg-primary-accent/60" />
    </div>
  );
}
