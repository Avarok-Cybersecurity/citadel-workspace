/**
 * A small item sitting inline in a chat composer: a leading icon and a label, with an optional
 * "x" in its top-right corner that clears it and an optional action on the item itself. Nothing
 * here is about files; a staged file is one use.
 *
 * The x's ring is small; its button is a 44px square (the app's tap floor), so it is easy to hit
 * with a thumb and does not sit on the item's own target. The item is 44px tall for the same
 * reason, the height of the composer’s own buttons. It is never wider than 288px or its container:
 * a long label is cut short with an ellipsis and carried whole by the tooltip.
 *
 * Hover is a colour change, drawn with the theme's tokens so it reads in light and dark. It is a
 * CSS transition, so the app's Animations switch (.reduce-motion) and the OS's reduced-motion
 * preference both clamp it to an instant change (index.css); Lite motion keeps it, since a colour
 * fading moves nothing.
 */
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface InlineChatItemBubbleProps {
  /** Decoration before the label; give it aria-hidden, the label names the item. */
  icon: ReactNode;
  /** The item's name: shown (cut short with an ellipsis when long), its tooltip, and the x's name. */
  label: string;
  /** Clears the item. Without it there is no x. */
  onClear?: () => void;
  /** The item's own action. Without it the item is not a control and pressing it does nothing. */
  onClick?: () => void;
}

const BODY: string = 'flex h-full min-w-0 flex-1 items-center gap-[6px] rounded-lg pl-[10px] text-left';

export function InlineChatItemBubble({ icon, label, onClear, onClick }: InlineChatItemBubbleProps): JSX.Element {
  const content: JSX.Element = (
    <>
      <span className="flex shrink-0 items-center">{icon}</span>
      <span className="truncate">{label}</span>
    </>
  );
  return (
    <span
      title={label}
      data-testid="inline-chat-item-bubble"
      className={cn(
        'relative inline-flex h-[44px] min-w-0 max-w-[min(100%,288px)] items-center rounded-lg border border-border bg-surface text-sm text-foreground',
        'transition-colors duration-200 ease-out hover:border-primary-accent hover:bg-primary/10 focus-within:border-primary-accent',
        onClear === undefined && 'pr-[10px]',
      )}
    >
      {onClick === undefined ? (
        <span className={BODY}>{content}</span>
      ) : (
        <button type="button" onClick={onClick} className={cn(BODY, 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring')}>
          {content}
        </button>
      )}
      {onClear !== undefined && (
        <button
          type="button"
          aria-label={`Remove ${label}`}
          onClick={onClear}
          className="group/clear relative h-[44px] w-[44px] shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            aria-hidden="true"
            className="absolute right-[4px] top-[4px] flex h-[16px] w-[16px] items-center justify-center rounded-full bg-foreground/15 text-foreground transition-colors duration-200 ease-out group-hover/clear:bg-destructive group-hover/clear:text-destructive-foreground"
          >
            <X className="h-[10px] w-[10px]" strokeWidth={3} />
          </span>
        </button>
      )}
    </span>
  );
}
