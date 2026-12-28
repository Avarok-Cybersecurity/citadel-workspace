/**
 * The published page's screen shares the settings cards' look; what differs is here. In px: the
 * root font is 14px, so rem sizes shrink.
 */
export { BUTTON, BUTTON_DANGER, BUTTON_PRIMARY, CARD, CARD_HEAD, CONTROL, FIELD, LABEL, MONO, MUTED, PILL_ACCENT, ROW } from '@/components/admin/workspace-settings/network/network-styles';

const SEGMENT: string = 'inline-flex min-h-[32px] flex-1 items-center justify-center whitespace-nowrap rounded-[8px] px-[12px] text-[13px] font-medium max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
export const SEGMENT_ON: string = `${SEGMENT} bg-card text-foreground shadow-sm`;
export const SEGMENT_OFF: string = `${SEGMENT} text-muted-foreground hover:text-foreground`;
