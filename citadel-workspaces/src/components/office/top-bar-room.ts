/**
 * How the node top bar shares its trail box between the node's name and its member group. Pure.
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
