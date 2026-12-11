/**
 * The measurements every person and group row in the sidebar shares, so Members and Conversations
 * read as one list: an avatar column, the name beside it, and the ⋮ at the right edge.
 *
 * The button's own left padding (SidebarMenuButton's p-2) is the first edge; AVATAR_BOX plus ROW_GAP
 * is the second, where every name starts. Checked by geometry: checks-sidebar-people.mjs.
 */

/**
 * One thin line, the same for a member, a contact, a group and "View all": 32px where there is a
 * mouse, 44px where there is a finger. In px, because the root font is 14px. The media query is the
 * one styles/touch-controls.css uses.
 */
export const ROW_HEIGHT: string = 'h-auto min-h-[32px] py-1 max-md:min-h-[44px] [@media(pointer:coarse)]:min-h-[44px]';

/** The avatar column. Anything wider moves the name off the shared edge. */
export const AVATAR_BOX: string = 'h-6 w-6 shrink-0';

/** Between the avatar, the name and what follows it. */
export const ROW_GAP: string = 'gap-2';

/**
 * Badge, scratchpad icon and role chip, close together and close to the name, which keeps the room: sixteen
 * characters fit beside badge and chip in the default sidebar (224px), in Safari's and Linux's wider system fonts as well.
 */
export const TRAILING: string = '-ml-1 flex shrink-0 items-center gap-1';

/** The unread count: a circle for one digit, a pill past that. */
export const UNREAD_BADGE: string = 'h-[18px] min-w-[18px] shrink-0 justify-center px-1 text-xs bg-primary text-primary-foreground';

/** The ⋮ and your own row's empty slot: one size, in px (the root font is 14px, so h-6 is 21px). */
export const ACTIONS_BOX: string = 'h-[24px] w-[24px] shrink-0';

/** Inside a button the ⋮ is drawn over: the room it takes, and the 2px a member row leaves. */
export const ROOM_FOR_ACTIONS: string = 'pr-[26px]';

/** The ⋮ itself: the size Button gives its icons, for the menus that are not a Button. */
export const ACTIONS_ICON: string = 'h-4 w-4';
