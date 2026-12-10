/**
 * "N new messages ↓": a chip floating over the bottom of the message area while there are
 * messages below the reader that they have not seen -- when the chat opened at its first unread
 * message, or when more arrived while they read further up.
 *
 * A chip, not a bubble: round, small, raised on a shadow, so it is never read as a message.
 * It goes when the reader reaches the bottom, and on its own after AUTO_DISMISS_MS; a later
 * arrival brings it back with the new count. Pressing it jumps to the newest message.
 *
 * The live region is always mounted: a region that appears together with its content is
 * announced unreliably, so only the chip inside it comes and goes. The exit animation needs the
 * chip mounted a moment after it closes.
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { ArrowDown } from 'lucide-react';
import { unseenLabel } from '@/lib/chat-scroll/stick';

interface NewMessagesPillProps {
  count: number;
  onView: () => void;
}

/** Matches the chip's fade-out (tailwind's animate-out). */
const EXIT_MS: number = 160;
/** Long enough to be noticed and read, short enough not to sit over the transcript. */
export const AUTO_DISMISS_MS: number = 6000;

export function NewMessagesPill({ count, onView }: NewMessagesPillProps): JSX.Element {
  // The count the chip last dismissed itself at: it stays away until the count grows past it.
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const open: boolean = count > 0 && (dismissedAt === null || count > dismissedAt);
  const [mounted, setMounted] = useState<boolean>(open);
  const lastCount: MutableRefObject<number> = useRef<number>(count);

  useEffect(() => {
    if (count === 0) setDismissedAt(null);
  }, [count]);

  useEffect(() => {
    if (open) {
      lastCount.current = count;
      setMounted(true);
      const dismiss: ReturnType<typeof setTimeout> = setTimeout((): void => setDismissedAt(count), AUTO_DISMISS_MS);
      return (): void => clearTimeout(dismiss);
    }
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => setMounted(false), EXIT_MS);
    return (): void => clearTimeout(timer);
  }, [open, count]);

  const label: string = unseenLabel(open ? count : lastCount.current);
  return (
    <div
      aria-live="polite"
      data-testid="new-messages-live"
      className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center"
    >
      {mounted && (
        <button
          type="button"
          onClick={onView}
          tabIndex={open ? 0 : -1}
          aria-label={`${label}, view the newest`}
          data-testid="new-messages-pill"
          data-state={open ? 'open' : 'closed'}
          className="pointer-events-auto inline-flex min-h-[44px] min-w-[44px] items-center gap-1.5 rounded-full border border-border bg-popover px-4 text-sm font-medium text-popover-foreground shadow-lg ring-1 ring-black/5 transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:opacity-0"
        >
          <span>{label}</span>
          <ArrowDown className="h-4 w-4 text-primary-accent" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
