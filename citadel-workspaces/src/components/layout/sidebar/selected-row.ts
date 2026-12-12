/**
 * How the sidebar shows which row you are on: a soft fill, bolder words, and the icon in the accent.
 *
 * A fill alone is not enough (the first one measured 1.37:1 against the sidebar, where a state needs
 * 3:1), and an outline in the accent carried it instead, the brightest line on the screen. The words'
 * weight and the icon's colour carry it now, beside the fill, and `aria-current` says it: nobody has
 * to tell two pale surfaces apart to know where they are.
 *
 * One function, in one place, because every list in the sidebar renders this state, and a function
 * rather than strings to concatenate: two classes setting one property are decided by the
 * stylesheet's order, not by the order they were written. `data-[active=true]` is SidebarMenuButton's
 * own fill for the same state, replaced here for that reason.
 *
 * No `ring-*`: SidebarMenuButton sets one for focus.
 */

/** Written out in full: Tailwind reads whole class names from this file. The alpha is the look's (theme/material). */
const SELECTED: string = [
  'bg-[hsl(var(--primary)/var(--m-sel-a,0.2))] hover:bg-[hsl(var(--primary)/var(--m-sel-a,0.2))] data-[active=true]:bg-[hsl(var(--primary)/var(--m-sel-a,0.2))]',
  'font-semibold data-[active=true]:font-semibold data-[active=true]:text-foreground [&>svg]:text-primary-accent',
].join(' ');

/** The classes for a sidebar row, given whether it is the one on screen. */
export function rowClass(isSelected: boolean): string {
  return `transition-colors text-foreground hover:text-foreground ${isSelected ? SELECTED : 'hover:bg-foreground/5 [&>svg]:text-muted-foreground'}`;
}
