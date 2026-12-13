/**
 * The one pill size on the chat header's status line: the security chip and the typing pill both
 * take it from here, so they cannot drift apart. 22px tall like the line, a 1px border on every
 * tone (transparent unless it means something) so a bordered chip is no bigger than the rest.
 */
export const STATUS_PILL: string = 'inline-flex h-[22px] shrink-0 items-center gap-[6px] rounded-full border px-[9px] text-[13px] font-medium leading-none';
