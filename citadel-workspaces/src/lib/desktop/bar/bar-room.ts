/**
 * How a desktop's bar is shared out, from its width alone. The notch stands in the middle and
 * nothing is ever put under it: the bar keeps a gap as wide as the notch grows, and some air. Left
 * of it are the front app's chip and its menus; the chip's name shortens first, then the last menus
 * fold into "More", and where not even two fit every menu is inside the chip. Pure.
 */
export type NotchView = 'rest' | 'grown' | 'menu' | 'hint';
export interface BarShape {
  readonly deskW: number;
  /** A maximised window is in front: its people and its buttons are in this row too. */
  readonly merged: boolean;
  /** Two capsules with the ground between them, in place of a bar from edge to edge. */
  readonly capsules: boolean;
}

/** Under this the notch is small, does not grow, and a merged row has no room for "Window". */
export const NARROW: number = 900;
const SNUG: number = 1100;
const REST: number = 312;
const REST_NARROW: number = 248;
const GROWN: number = 416;
const OPEN: number = 440;
const AIR: number = 48;
const EDGE: Readonly<Record<'bar' | 'capsules', number>> = { bar: 8, capsules: 30 };

export const notchGrows = ({ deskW, merged }: BarShape): boolean => deskW >= (merged ? SNUG : NARROW);
export function notchWidth(shape: BarShape, view: NotchView): number {
  const rest: number = shape.deskW < NARROW ? REST_NARROW : REST;
  if (view === 'rest') return rest;
  return Math.min(shape.deskW - 32, view === 'grown' ? GROWN : OPEN);
}
/** What is left of the notch, or right of it. */
export const sideRoom = (shape: BarShape): number => Math.max(0, (shape.deskW - notchWidth(shape, notchGrows(shape) ? 'grown' : 'rest') - AIR) / 2 - EDGE[shape.capsules ? 'capsules' : 'bar']);

export interface MenusAsked { readonly room: number; /** The chip with its whole name, and at the shortest it is let. */ readonly chip: number; readonly chipLeast: number; /** Each title's width, in order. */ readonly titles: readonly number[]; readonly more: number }
export interface MenusFit { /** The chip's width at most. */ readonly chip: number; /** The titles shown; the rest are in "More". */ readonly shown: number; /** Nothing beside the chip: everything is in it. */ readonly folded: boolean }

const sum = (all: readonly number[]): number => all.reduce((a: number, b: number): number => a + b, 0);
export function fitMenus({ room, chip, chipLeast, titles, more }: MenusAsked): MenusFit {
  const least: number = Math.min(chip, chipLeast);
  const with_ = (shown: number, beside: number): MenusFit => ({ chip: Math.max(least, Math.min(chip, room - beside)), shown, folded: false });
  const all: number = sum(titles);
  if (least + all <= room) return with_(titles.length, all);
  for (let shown: number = titles.length - 1; shown >= 1; shown -= 1) {
    const beside: number = sum(titles.slice(0, shown)) + more;
    if (least + beside <= room) return with_(shown, beside);
  }
  return { chip: Math.max(least, Math.min(chip, room)), shown: 0, folded: true };
}

/** In a merged row: whether "Window" still has room, and how many faces are drawn at most. */
export const windowFolds = ({ deskW, merged }: BarShape): boolean => merged && deskW < NARROW;
export const rowFaces = (deskW: number): number => (deskW < NARROW ? 1 : deskW < SNUG ? 2 : 4);
