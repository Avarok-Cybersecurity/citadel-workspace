/**
 * What shows while a part of the Calendar loaded on first use (the event popover, the custom
 * length dialog, the Calendar column) is still on its way: a short status where it will appear,
 * so a click is seen to have been heard.
 */
import type { CSSProperties } from 'react';

/** `inline`: in the flow, where the part will be. `center`: over the page, as a dialog. A rect: beside that element. */
export type LoadingAt = 'inline' | 'center' | DOMRect;

const FLOATING: string = 'fixed z-overlay rounded-md border border-border bg-popover px-3 py-1.5 text-sm text-muted-foreground shadow-md';

export function LoadingNote({ text, at }: { text: string; at: LoadingAt }): JSX.Element {
  if (at === 'inline') return <p role="status" data-testid="calendar-loading" className="m-[16px] text-sm text-muted-foreground">{text}</p>;
  const style: CSSProperties | undefined = at === 'center' ? undefined : { top: at.bottom + 6, left: Math.max(8, at.left) };
  const place: string = at === 'center' ? ' left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2' : '';
  return <p role="status" data-testid="calendar-loading" className={FLOATING + place} style={style}>{text}</p>;
}
