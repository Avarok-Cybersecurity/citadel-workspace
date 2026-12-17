/** The panel's shared class lists: one definition of the small button and the pills. */

/** 28px where there is a mouse, 44px under a finger (px: the root font is 14px). */
export const SMALL_BUTTON: string =
  'inline-flex min-h-[28px] items-center justify-center gap-[6px] whitespace-nowrap rounded-[10px] border border-border bg-card px-[10px] text-[12px] text-foreground hover:bg-accent max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50';

export const PILL: string = 'inline-flex items-center gap-[3px] whitespace-nowrap rounded-full bg-surface px-[6px] text-[10.5px] leading-[17px] text-muted-foreground';

export const PILL_MANUAL: string = 'inline-flex items-center gap-[3px] whitespace-nowrap rounded-full bg-primary/15 px-[6px] text-[10.5px] font-semibold leading-[17px] text-primary-accent';

export const SECTION_HEADING: string = 'm-0 mb-[6px] text-[12px] font-semibold uppercase tracking-[0.05em] text-muted-foreground';
