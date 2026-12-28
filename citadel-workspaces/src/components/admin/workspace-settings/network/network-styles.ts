/**
 * The classes Settings → Network's cards share. In px: the root font is 14px, so rem sizes shrink.
 * Controls are 36px with a mouse and 44px under a finger or on a phone.
 */
export const CARD: string = 'overflow-hidden rounded-[14px] border border-border bg-card';
export const CARD_HEAD: string = 'flex flex-wrap items-center justify-between gap-[10px] border-b border-border px-[16px] py-[12px]';
export const ROW: string = 'flex flex-wrap items-center gap-[12px] px-[16px] py-[12px] [&+&]:border-t [&+&]:border-border';
export const ICON_TILE: string = 'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] bg-surface text-foreground';
export const ICON_TILE_OURS: string = 'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] bg-gradient-to-br from-primary to-primary-accent text-primary-foreground';
export const PILL: string = 'inline-flex shrink-0 items-center gap-[3px] whitespace-nowrap rounded-full bg-surface px-[6px] text-xs leading-[17px] text-muted-foreground';
export const PILL_ACCENT: string = 'inline-flex shrink-0 items-center gap-[4px] whitespace-nowrap rounded-full bg-primary/15 px-[8px] text-[12px] font-semibold leading-[20px] text-primary-accent';
const TAP: string = 'min-h-[36px] max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]';
export const BUTTON: string = `inline-flex ${TAP} items-center justify-center gap-[6px] whitespace-nowrap rounded-[10px] border border-border bg-card px-[12px] text-[13px] font-medium text-foreground hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50`;
export const BUTTON_PRIMARY: string = `inline-flex ${TAP} items-center justify-center gap-[6px] whitespace-nowrap rounded-[10px] border border-transparent bg-primary px-[12px] text-[13px] font-medium text-primary-foreground hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50`;
export const BUTTON_DANGER: string = BUTTON.replace('text-foreground', 'text-destructive-emphasis');
export const ICON_BUTTON: string = `${BUTTON} w-[36px] px-0 max-md:w-[44px] [@media(pointer:coarse)]:w-[44px]`;
export const FIELD: string = 'grid min-w-0 gap-[5px]';
export const LABEL: string = 'text-[13px] font-medium text-foreground';
export const CONTROL: string = `w-full ${TAP} rounded-[8px] border border-control-border bg-card px-[10px] py-[7px] text-[13px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-[3px] aria-[invalid=true]:ring-destructive/15`;
export const OPTION_CARD: string = `flex ${TAP} cursor-pointer items-start gap-[8px] rounded-[9px] border border-border px-[10px] py-[8px] text-[13px] has-[:checked]:border-primary-accent has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring`;
export const MUTED: string = 'text-[12px] text-muted-foreground';
export const MONO: string = '[overflow-wrap:anywhere] font-mono text-[12px] text-muted-foreground';
