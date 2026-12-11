/**
 * The delivery tick on a sent message, and the details it opens.
 *
 * The details used to be a hover tooltip above the tick, then a popover beside it: both floated over
 * the very message they described (measured: at phone width the card hid the bubble's text), and the
 * tooltip held a Copy button inside something that vanishes when the pointer leaves. They open IN
 * the message now, under its line, as a disclosure: a button you press (or tab to and open) that
 * pushes the content below it down instead of covering anything.
 *
 * Two parts because the panel is not a child of the row the tick sits in; the footer owns the state.
 */
import type { ReactNode } from 'react';

interface StatusTickProps {
  /** What the tick says, in words: the button's name, since the icon alone is a colour and a shape. */
  label: string;
  open: boolean;
  onToggle: () => void;
  /** The id of the panel this button opens. */
  panelId: string;
  children: ReactNode;
}

export function StatusTick({ label, open, onToggle, panelId, children }: StatusTickProps): JSX.Element {
  return (
    <button
      type="button"
      aria-label={`${label}. ${open ? 'Hide' : 'Show'} details`}
      aria-expanded={open}
      aria-controls={panelId}
      data-testid="message-status-details-trigger"
      onClick={onToggle}
      // 24px for a mouse and 44px for a finger without growing the 18px line it stands in, so your own messages
      // keep the same distance as anybody's: the rest is taken back in margin, most of it below, and to the right of a tick with no words (to its left under a finger, where the right is the screen's edge).
      className="-my-[3px] -mr-[8px] has-[span]:mr-0 inline-flex min-h-[24px] min-w-[24px] items-center justify-start coarse:justify-end gap-[4px] rounded px-[2px] coarse:-mb-[18px] coarse:-mt-[8px] coarse:min-h-[44px] coarse:min-w-[44px] coarse:-ml-[25px] coarse:mr-0 coarse:pb-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </button>
  );
}

export function StatusPanel({ id, children }: { id: string; children: ReactNode }): JSX.Element {
  return (
    <div
      id={id}
      data-testid="message-status-details"
      className="max-w-full rounded-md border border-border bg-background p-3 text-left text-foreground shadow-sm"
    >
      {children}
    </div>
  );
}
