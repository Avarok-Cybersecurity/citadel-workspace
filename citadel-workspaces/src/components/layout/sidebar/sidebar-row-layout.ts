/**
 * The measurements every row and heading in the sidebar shares, so the spaces, the people and the
 * conversations read as one list: an icon or a picture at the left edge, the name beside it, and
 * whatever ends the row in one column at the right edge, the headings' "+" in it too.
 *
 * In px, because the root font is 14px. `coarse:` is a finger, whose targets are 44px. Checked by
 * geometry: checks-sidebar-people.mjs and checks-sidebar-edge.mjs.
 */

/** One thin line, the same for a place, a space, a person and a group: 36px, 44px on a phone or under a finger. */
export const ROW_HEIGHT: string = 'h-auto min-h-[36px] gap-[10px] rounded-[9px] py-[4px] pl-[10px] pr-[8px] max-md:min-h-[44px] coarse:min-h-[44px]';

/** The picture column. Anything wider moves the name off the shared edge. */
export const AVATAR_BOX: string = 'h-[24px] w-[24px] shrink-0 max-md:h-[28px] max-md:w-[28px]';

/** The initials in it, with the root font. */
export const AVATAR_TEXT: string = 'text-[length:calc(10rem/14)] max-md:text-[length:calc(11rem/14)]';

/** Between the picture, the name and what follows it. */
export const ROW_GAP: string = 'gap-[10px]';

/** Badge and role mark, close together and close to the name, which keeps the room. */
export const TRAILING: string = '-ml-[6px] flex shrink-0 items-center gap-[6px] empty:hidden';

/** The unread count: a circle for one digit, a pill past that. */
export const UNREAD_BADGE: string = 'h-[20px] min-w-[20px] shrink-0 justify-center px-[5px] text-[length:calc(11rem/14)] font-semibold bg-primary text-primary-foreground';

/** What ends a row: its own menu, or on your row the scratchpad's picture. */
export const ACTIONS_BOX: string = 'h-[24px] w-[24px] shrink-0 coarse:h-[44px] coarse:w-[44px]';

/** Where that stands: over the row, so the row's fill runs under it; centred 16px from the edge (22px under a finger). */
export const ACTIONS_PLACE: string = 'absolute right-[4px] top-1/2 -translate-y-1/2 coarse:right-0';

/** Inside a row it is drawn over: the room it takes. */
export const ROOM_FOR_ACTIONS: string = 'pr-[32px] coarse:pr-[46px]';

/** A row ending in a count instead: the count's middle stands where the menus' does. */
export const ENDS_IN_A_COUNT: string = 'pr-[6px] coarse:pr-[12px]';

/** A quiet control in that column: the menus, and the buttons beside the headings. */
export const QUIET_CONTROL: string = 'inline-flex items-center justify-center rounded-[7px] text-muted-foreground hover:bg-foreground/10 hover:text-foreground data-[state=open]:bg-foreground/10 data-[state=open]:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';

/** A heading's button: 28px, its middle in the same column as the rows' menus. */
export const HEADING_CONTROL: string = `${QUIET_CONTROL} h-[28px] w-[28px] shrink-0 coarse:h-[44px] coarse:w-[44px]`;

/** The ⋮ itself. */
export const ACTIONS_ICON: string = 'h-[16px] w-[16px]';
