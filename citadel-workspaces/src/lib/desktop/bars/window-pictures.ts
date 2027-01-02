/**
 * Small pictures of windows, as the Shelf start bar shows them, without the DOM: which are held,
 * what can be pictured at all, how large a picture is, and when one is taken. The rules are
 * docs/plans/start-bar-window-pictures.md's. A picture is whatever the page makes of a window
 * (`P`): this module never looks inside one, it only says which to keep and which to let go, and
 * hands back what was let go so that its memory can be freed.
 */
export interface PictureLimits {
  /** A picture's largest width and height, px. */
  readonly width: number;
  readonly height: number;
  /** How many pictures are held at once. */
  readonly most: number;
  /** A window with more elements than this is not copied. */
  readonly elements: number;
}
export const PICTURE_LIMITS: PictureLimits = { width: 192, height: 108, most: 24, elements: 3000 };

export interface Held<P> { readonly id: number; readonly picture: P }
/** The pictures held, the one taken longest ago first. */
export type Pictures<P> = readonly Held<P>[];
export interface Change<P> { readonly held: Pictures<P>; readonly dropped: readonly P[] }

/** A picture just taken joins the others: it replaces its window's earlier one, and past the most the oldest go. */
export function withPicture<P>(held: Pictures<P>, taken: Held<P>, most: number): Change<P> {
  const others: Held<P>[] = held.filter((h: Held<P>): boolean => h.id !== taken.id);
  const all: Held<P>[] = [...others, taken];
  const over: number = Math.max(0, all.length - most);
  return {
    held: all.slice(over),
    dropped: [...held.filter((h: Held<P>): boolean => h.id === taken.id), ...all.slice(0, over)].map((h: Held<P>): P => h.picture),
  };
}

/** Only the pictures of windows that are still open. */
export function onlyOf<P>(held: Pictures<P>, open: ReadonlySet<number>): Change<P> {
  return { held: held.filter((h: Held<P>): boolean => open.has(h.id)), dropped: held.filter((h: Held<P>): boolean => !open.has(h.id)).map((h: Held<P>): P => h.picture) };
}

export function emptied<P>(held: Pictures<P>): Change<P> {
  return { held: [], dropped: held.map((h: Held<P>): P => h.picture) };
}

export function pictureFor<P>(held: Pictures<P>, id: number): P | null {
  return held.find((h: Held<P>): boolean => h.id === id)?.picture ?? null;
}

/** What a window holds, as far as picturing it goes. */
export interface WindowHolds {
  readonly elements: number;
  /** Frames: the page cannot see into one, and a copy of one would start its app again. */
  readonly frames: number;
  /** Canvases the browser will not let the page read. */
  readonly closedCanvases: number;
}

/** Whether a true picture can be made. Where not, the window stands as its app's icon on a card: never a picture with a hole in it. */
export function canBePictured(holds: WindowHolds, limits: PictureLimits): boolean {
  return holds.elements > 0 && holds.elements <= limits.elements && holds.frames === 0 && holds.closedCanvases === 0;
}

/** The picture's size: the window's shape, inside the limit, never larger than the window. */
export function pictureSize(windowW: number, windowH: number, limits: PictureLimits): { readonly width: number; readonly height: number } {
  if (windowW <= 0 || windowH <= 0) return { width: 1, height: 1 };
  const scale: number = Math.min(1, limits.width / windowW, limits.height / windowH);
  return { width: Math.max(1, Math.round(windowW * scale)), height: Math.max(1, Math.round(windowH * scale)) };
}

/** The window to picture after what is in front changed: the one just left, while it is still open. */
export function leftBehind(wasFront: number | null, nowFront: number | null, open: ReadonlySet<number>): number | null {
  return wasFront !== null && wasFront !== nowFront && open.has(wasFront) ? wasFront : null;
}

/**
 * What makes a picture of a window: the only thing here that touches the page. `E` is the
 * window as the page has it, `P` the picture made of it.
 */
export interface PictureTaker<E, P> {
  /** The window with this id, as it stands in the page now. */
  readonly find: (id: number) => E | null;
  readonly holds: (window: E) => WindowHolds;
  /** Null where no true picture could be made after all. */
  readonly take: (window: E, limits: PictureLimits) => Promise<P | null>;
  /** Gives a picture's memory back. */
  readonly free: (picture: P) => void;
}
