/** The peer's presence on the status line: a coloured dot, then a quiet word. */
import type { StatusDisplay } from '@/lib/chat-header/status-display';

export function Presence({ status, phone }: { status: StatusDisplay; phone: boolean }): JSX.Element {
  return (
    <span className="inline-flex min-w-0 items-center gap-[6px]">
      <span
        className={`${phone ? 'h-[7px] w-[7px]' : 'h-[8px] w-[8px]'} shrink-0 rounded-full ${status.color ?? ''}`}
        style={status.customColor ? { backgroundColor: status.customColor } : undefined}
        aria-hidden="true"
      />
      <span data-testid="chat-peer-status" className={`truncate ${status.textColor}`}>{status.text}</span>
    </span>
  );
}
