/**
 * How the node top bar shares its trail box between the node's name and its member group, and
 * whether the node's tabs may join the bar at all (`tabsFitBar`). Pure.
 *
 * 1. The name keeps a reserve -- a share of the box, at most 160px -- or its whole width if shorter.
 * 2. The group gets what is left after the ancestors at their smallest and that reserve; it shrinks
 *    itself to fit (avatar-group-layout.ts): fewer faces, then the count, then nothing.
 * 3. Only once the group is gone does the name truncate below its reserve.
 * The actions sit outside this box and never shrink.
 *
 * One rule at every width: on a desktop the reserve is 160px, on a 390px phone 30% of the
 * box. The DOM is read by use-top-bar-room.ts and nowhere else.
 */
export const NAME_RESERVE_MAX_PX: number = 160;
export const NAME_RESERVE_SHARE: number = 0.3;

/** The least of the name that still tells one node from another; a shorter name needs only its own width. */
export const NAME_READABLE_PX: number = 40;
/** The most of the bar the tabs take when they stand in it; past it their row scrolls. */
export const TABS_SHARE_MAX: number = 0.65;

export interface TopBarMeasure {
  /** The trail box's width: trail and group together. */
  boxPx: number;
  /** The gap the box puts between the trail and the group. */
  gapPx: number;
  /** Everything in the trail but the name, at its smallest: ancestors, "…", chevrons and gaps. */
  trailFixedPx: number;
  /** The name's full width, untruncated. */
  nameNaturalPx: number;
}

export interface TopBarRoom {
  /** The name is not squeezed below this while the group is shown. */
  nameMinPx: number;
  /** What the group may take. */
  groupAvailablePx: number;
}

export function topBarRoom({ boxPx, gapPx, trailFixedPx, nameNaturalPx }: TopBarMeasure): TopBarRoom {
  const reserve: number = Math.min(NAME_RESERVE_MAX_PX, Math.floor(boxPx * NAME_RESERVE_SHARE));
  const nameFloor: number = Math.min(nameNaturalPx, reserve);
  return {
    nameMinPx: Math.max(0, Math.min(nameFloor, boxPx - trailFixedPx)),
    groupAvailablePx: Math.max(0, boxPx - trailFixedPx - nameFloor - gapPx),
  };
}

export interface BarMeasure {
  /** The bar's width inside its padding. */
  innerPx: number;
  /** The actions, which never shrink. */
  actionsPx: number;
  /** The gap between the bar's parts. */
  gapPx: number;
  trailFixedPx: number;
  nameNaturalPx: number;
}

/** What the bar offers the tabs. Nothing here moves when the tabs do, so the answer cannot flip-flop. */
export interface TabsRoom {
  /** What is left beside the actions and the trail with its name still readable; negative where even that does not fit. */
  freePx: number;
  /** The widest the tabs are drawn in the bar (TABS_SHARE_MAX). */
  mostPx: number;
}

export function tabsRoom({ innerPx, actionsPx, gapPx, trailFixedPx, nameNaturalPx }: BarMeasure): TabsRoom {
  return {
    freePx: innerPx - actionsPx - 2 * gapPx - trailFixedPx - Math.min(nameNaturalPx, NAME_READABLE_PX),
    mostPx: Math.floor(innerPx * TABS_SHARE_MAX),
  };
}

/** Whether a tab row `tabsPx` wide may stand in the bar. Where it may not, it keeps its own row below. */
export function tabsFitBar(tabsPx: number, { freePx, mostPx }: TabsRoom): boolean {
  return Math.min(tabsPx, mostPx) <= freePx;
}
