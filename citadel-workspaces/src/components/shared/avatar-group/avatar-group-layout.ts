/**
 * How an AvatarGroup draws a set of people in the room it has. Pure: no DOM, no React.
 *
 * The rule, in order: fewer faces, then a count pill (a people glyph and the total), then nothing.
 * `max` counts circles, the "+N" one included, so a group's width is fixed by `max` alone; "+1" never
 * appears, because the circle it would take can draw that person. A face and a "+11" say less than
 * "12", so below three circles a group of three or more is the pill.
 *
 * Sizes are px, never rem: the root font is 14px, so rem sizes shrink.
 */

export const AVATAR_GROUP_SIZES: readonly AvatarGroupSize[] = [20, 24, 28, 32, 40, 64];
export type AvatarGroupSize = 20 | 24 | 28 | 32 | 40 | 64;

/**
 * 'pie' (up to three photos in one circle, for a group conversation's icon) is reserved and not built
 * yet: design D3, to be built with that icon. Asking for it throws rather than drawing something else.
 */
export type AvatarGroupLayout = 'stack' | 'pie';

/** How far each face slides under the one before it, by size. Its label is fitted to what stays in sight (labelRoom). */
export const AVATAR_OVERLAP_PX: Readonly<Record<AvatarGroupSize, number>> = { 20: 4, 24: 4, 28: 5, 32: 6, 40: 8, 64: 16 };

/** The count pill's fixed width, by size: a people glyph and up to "99+". */
export const COUNT_PILL_PX: Readonly<Record<AvatarGroupSize, number>> = { 20: 40, 24: 44, 28: 44, 32: 48, 40: 56, 64: 80 };

/** The ring around every circle, in the colour of what the group sits on. Part of the circle's size. */
export const AVATAR_RING_PX: number = 2;

/** A circle's text at full size, by circle size; a label wider than its room is drawn smaller (labelFontPx). */
export const LABEL_PX: Readonly<Record<AvatarGroupSize, number>> = { 20: 12, 24: 12, 28: 12, 32: 12, 40: 14, 64: 22 };

/**
 * The largest "+N" that reads in a circle of each size. A 20px circle has 12px of room beside the 4px
 * overlap, where "+36" would be 6px type, so past nine it says "9+". The accessible name is exact.
 */
const OVERFLOW_CAP: Readonly<Record<AvatarGroupSize, number>> = { 20: 9, 24: 9, 28: 99, 32: 99, 40: 99, 64: 99 };

/** The space a label keeps from each side of its room. */
const LABEL_CLEARANCE_PX: number = 1;

/** Below this many circles, a group at least this large is shown as the count. */
const MIN_STACK_CIRCLES: number = 3;
const COUNT_CAP: number = 99;

export type AvatarGroupMode = 'faces' | 'count' | 'hidden';

export interface FitInput {
  layout: AvatarGroupLayout;
  total: number;
  /** Most circles drawn, the "+N" circle included. */
  max: number;
  sizePx: AvatarGroupSize;
  /** The width the group may take; null is unconstrained. */
  availablePx: number | null;
  /** The smallest the group's target may be (44 for a button, 0 for a picture inside one). */
  minHitPx: number;
}

export interface AvatarGroupFit {
  mode: AvatarGroupMode;
  /** Faces drawn; 0 unless `mode` is 'faces'. */
  faces: number;
  /** People not drawn as a face: the "+N", or everyone when counted or hidden. */
  overflow: number;
  /** What is drawn. */
  widthPx: number;
  /** What it takes in the layout: the drawing, widened to the hit area. */
  footprintPx: number;
}

export function stackWidthPx(circles: number, sizePx: AvatarGroupSize): number {
  return circles === 0 ? 0 : sizePx + (circles - 1) * (sizePx - AVATAR_OVERLAP_PX[sizePx]);
}

function assertDrawable({ layout, total, max, sizePx, availablePx, minHitPx }: FitInput): void {
  if (layout === 'pie') throw new Error('the pie layout is reserved and not built yet');
  if (!Number.isInteger(total) || total < 0) throw new Error(`total must be a whole number of people, got ${total}`);
  if (!Number.isInteger(max) || max < 2) throw new Error(`max must be at least 2 circles, got ${max}`);
  if (!(sizePx in AVATAR_OVERLAP_PX)) throw new Error(`no avatar group size ${sizePx}px`);
  if (availablePx !== null && !Number.isFinite(availablePx)) throw new Error(`availablePx must be finite or null, got ${availablePx}`);
  if (!Number.isFinite(minHitPx) || minHitPx < 0) throw new Error(`minHitPx must be a width, got ${minHitPx}`);
}

export function fitAvatarGroup(input: FitInput): AvatarGroupFit {
  assertDrawable(input);
  const { total, max, sizePx, availablePx, minHitPx } = input;
  const hidden: AvatarGroupFit = { mode: 'hidden', faces: 0, overflow: total, widthPx: 0, footprintPx: 0 };
  if (total === 0) return hidden;
  const footprint = (widthPx: number): number => Math.max(widthPx, minHitPx);
  const fits = (widthPx: number): boolean => availablePx === null || footprint(widthPx) <= availablePx;

  for (let circles: number = Math.min(total, max); circles >= Math.min(total, MIN_STACK_CIRCLES); circles -= 1) {
    const widthPx: number = stackWidthPx(circles, sizePx);
    if (!fits(widthPx)) continue;
    const faces: number = circles === total ? total : circles - 1;
    return { mode: 'faces', faces, overflow: total - faces, widthPx, footprintPx: footprint(widthPx) };
  }
  const pill: number = COUNT_PILL_PX[sizePx];
  if (fits(pill)) return { mode: 'count', faces: 0, overflow: total, widthPx: pill, footprintPx: footprint(pill) };
  return hidden;
}

/** The "+N" circle's text, capped at what its size can show. */
export function overflowText(overflow: number, sizePx: AvatarGroupSize): string {
  const cap: number = OVERFLOW_CAP[sizePx];
  return overflow > cap ? `${cap}+` : `+${overflow}`;
}

/** A face's letters: one where two would not fit beside the overlap. */
export function faceInitials(initials: string, sizePx: AvatarGroupSize): string {
  return sizePx < 28 ? initials.slice(0, 1) : initials;
}

export interface LabelRoom {
  /** The widest the label may be. */
  widthPx: number;
  /** How far right of the circle's centre the part in sight is centred. */
  shiftPx: number;
}

/** Where a circle's label goes: inside its own ring, and clear of the circle before it (ring included). */
export function labelRoom(sizePx: AvatarGroupSize, isFirst: boolean): LabelRoom {
  const left: number = isFirst ? AVATAR_RING_PX : AVATAR_OVERLAP_PX[sizePx];
  return {
    widthPx: sizePx - left - AVATAR_RING_PX - 2 * LABEL_CLEARANCE_PX,
    shiftPx: (left - AVATAR_RING_PX) / 2,
  };
}

/** The text size at which a label `naturalPx` wide at `basePx` fits `roomPx`; never larger than `basePx`. */
export function labelFontPx(naturalPx: number, basePx: number, roomPx: number): number {
  return naturalPx <= roomPx ? basePx : Math.floor((basePx * roomPx * 10) / naturalPx) / 10;
}

/** The count pill's text. */
export function countText(total: number): string {
  return total > COUNT_CAP ? `${COUNT_CAP}+` : String(total);
}

export interface GroupNoun {
  one: string;
  many: string;
}

/** "12 members: Alice Kim, Marc Brown, and 10 others" -- at most two people by name. */
export function avatarGroupLabel({ total, names, noun }: { total: number; names: readonly string[]; noun: GroupNoun }): string {
  const head: string = `${total} ${total === 1 ? noun.one : noun.many}`;
  const named: readonly string[] = names.slice(0, Math.min(2, total));
  if (named.length === 0) return head;
  const others: number = total - named.length;
  const rest: string = `${others} ${others === 1 ? 'other' : 'others'}`;
  if (others === 0) return `${head}: ${named.join(' and ')}`;
  if (named.length === 1) return `${head}: ${named[0]} and ${rest}`;
  return `${head}: ${named.join(', ')}, and ${rest}`;
}
