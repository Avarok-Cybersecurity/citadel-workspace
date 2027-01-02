/**
 * A start bar, as data: the bar at the foot of the desktop, named once. A person chooses a bar
 * and a look apart (any bar with any look); a look says surfaces, shapes and colours, a bar says
 * what stands where and how it behaves. Neither names the other.
 *
 * What a bar measures is here and nowhere else: the model that decides what fits (bar-fit.ts)
 * and the bar's stylesheet (through `fitVars`) read the same numbers, so what was computed is
 * what is drawn.
 */
export const BAR_IDS = ['baseline', 'sill', 'islands', 'filament', 'shelf'] as const;
export type BarId = (typeof BAR_IDS)[number];
/** The bar a person who has not chosen gets. */
export const FIRST_BAR: BarId = 'baseline';
export const isBarId = (id: string): id is BarId => (BAR_IDS as readonly string[]).includes(id);

/** Which windows carry their name in the bar: every one, the one in front, or none (then a name is said on pointing, focus and touch). */
export type NameLevel = 'all' | 'front' | 'none';

/** Widths in px. Everything a bar holds has a width known before it is drawn. */
export interface BarFit {
  /** What the bar leaves free of the desktop's width, both sides together. */
  readonly inset: number;
  /** Its own padding, both ends together, and the gaps between its zones, all of them together. */
  readonly pad: number;
  readonly start: number;
  /** What the word beside the mark adds, in a look that writes it. */
  readonly startWord: number;
  readonly findField: number;
  readonly findIcon: number;
  readonly tidy: number;
  /** A window's box with its name, at its widest and at its narrowest, and without its name. */
  readonly named: number;
  readonly namedLeast: number;
  readonly plate: number;
  /** What the count of an app's windows adds to its box. */
  readonly count: number;
  /** What each further window adds to its app's box, where they stand as a stack and not as a number, and how many of them at most are drawn so (1: none but the first). */
  readonly stackStep: number;
  readonly stackMost: number;
  /** Between two windows' boxes. */
  readonly between: number;
  /** Where a window's name stands: beside its plate, or under it (then the box is as wide as the wider of the two). */
  readonly nameAt: 'beside' | 'under';
  /** The levels this bar may show, the fullest first. */
  readonly names: readonly NameLevel[];
  /** The desktop's width from which the bar opens out: below it only its tightest names stand and the search is a glyph, whatever room there is. Infinity: it never does. */
  readonly openFrom: number;
  /** What it holds on to longer as room runs out: the windows' names, or the search as a field. */
  readonly keeps: 'names' | 'search';
  /** A desktop's marker, what the current one adds, and one of the two tools beside them (the organisation, a new desktop). */
  readonly desk: number;
  readonly deskOn: number;
  readonly deskTool: number;
  /** One suspended box with its gap. */
  readonly box: number;
  /** A running call with its time, and without. */
  readonly call: number;
  readonly callLeast: number;
  /** The VPN's shield alone, and what a word beside it adds per character. */
  readonly vpn: number;
  readonly letter: number;
  /** The clock's padding; its text is measured by `letter`. */
  readonly clock: number;
}

/** The room a bar takes from the windows, px from the foot: at rest, and while the window in front fills the screen. */
export interface BarRoom { readonly rest: number; readonly filled: number }

/**
 * A bar on a phone: the row's height, the most it stands in from the screen's sides (both together; less where the row needs the room), and
 * what of the foot the ground shows through under it (0 where the row stands under the stage, its whole reach where it floats or has round corners).
 */
export interface BarPhone { readonly height: number; readonly inset: number; readonly under: number }

/** The bar in miniature, for where it is chosen: how much of the width it takes, how many pieces, whether it stands off the edge, and how tall. */
export interface BarSketch { readonly span: 'full' | 'content'; readonly pieces: 1 | 3; readonly floats: boolean; readonly height: number; readonly ink: 'look' | 'black' }

export interface BarSpec {
  readonly id: BarId;
  readonly name: string;
  /** One line under the name, where a person chooses. */
  readonly about: string;
  /** What a person should know of it while it is the one in use, said where it is chosen; null where there is nothing to say. */
  readonly note: string | null;
  readonly fit: BarFit;
  readonly room: BarRoom;
  readonly sketch: BarSketch;
  readonly phone: BarPhone;
}

/** A finger's reach, px: what a control is at least, both ways, where the pointer is a finger. */
export const FINGER: number = 44;
/** Between two suspended boxes, px: a box's measure (`box`) is the box and this gap. */
export const BOX_GAP: number = 3;

/**
 * The same bar under a finger: every control at least a finger wide. Nothing else changes, so its
 * names and its words give way sooner, by the same rule (bar-fit.ts). A control's height is the
 * stylesheet's: a bar has room above and below, it has none to the sides.
 */
export function forFingers(fit: BarFit): BarFit {
  const reach = (px: number): number => Math.max(px, FINGER);
  return { ...fit, start: reach(fit.start), findIcon: reach(fit.findIcon), tidy: reach(fit.tidy), plate: reach(fit.plate), desk: reach(fit.desk), deskTool: reach(fit.deskTool), box: Math.max(fit.box, FINGER + BOX_GAP), vpn: reach(fit.vpn) };
}

/** A bar's measures as the custom properties its stylesheet reads. */
export function fitVars(fit: BarFit): Record<string, string> {
  return {
    '--sb-start': `${fit.start}px`, '--sb-find': `${fit.findField}px`, '--sb-find-icon': `${fit.findIcon}px`, '--sb-tidy': `${fit.tidy}px`,
    '--sb-plate': `${fit.plate}px`, '--sb-count': `${fit.count}px`, '--sb-between': `${fit.between}px`,
    '--sb-desk': `${fit.desk}px`, '--sb-tool': `${fit.deskTool}px`, '--sb-desk-on': `${fit.desk + fit.deskOn}px`, '--sb-box': `${fit.box}px`, '--sb-box-gap': `${BOX_GAP}px`, '--sb-call': `${fit.call}px`, '--sb-call-least': `${fit.callLeast}px`, '--sb-vpn': `${fit.vpn}px`,
  };
}
