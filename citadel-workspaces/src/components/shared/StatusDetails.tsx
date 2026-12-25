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
      // keep the same distance as anybody's: the rest is taken back in margin, most of it below. With a mouse the target
      // stands the line's 4px from the time and draws the tick at its start, 4px from the time as approved; the width it
      // needs beyond the tick stays inside the line, since past the line's end the conversation's edge cuts it.
      // A finger's target reaches back over the time: the tick alone is narrower than 44px. With "Seen" beside it
      // the target is wider than 44px already, so it takes nothing back, or the tick and the word sat on the time.
      className="-my-[3px] inline-flex min-h-[24px] min-w-[24px] items-center justify-start gap-[4px] rounded px-0 has-[span]:px-[2px] coarse:justify-end coarse:px-[2px] coarse:-mb-[18px] coarse:-mt-[8px] coarse:min-h-[44px] coarse:min-w-[44px] coarse:-ml-[27px] coarse:has-[span]:ml-0 coarse:pb-[10px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
