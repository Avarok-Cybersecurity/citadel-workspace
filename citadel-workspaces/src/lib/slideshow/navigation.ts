/**
 * Where a slideshow is and where it can go: the one decision behind its chevrons, its arrow keys
 * and its Next/Finish answer (components/slideshow/SlideshowModal.tsx). Pure, with no React.
 */

export interface SlidePosition {
  readonly index: number;
  readonly count: number;
}

export type Direction = 'back' | 'forward';
export type PrimaryAction = 'next' | 'finish';

export function firstSlide(count: number): SlidePosition {
  if (!Number.isInteger(count) || count < 1) throw new Error(`A slideshow needs at least one slide (given ${count})`);
  return { index: 0, count };
}

export function canGo(at: SlidePosition, direction: Direction): boolean {
  return direction === 'back' ? at.index > 0 : at.index < at.count - 1;
}

/** One slide that way; where there is none, where it already is. */
export function go(at: SlidePosition, direction: Direction): SlidePosition {
  if (!canGo(at, direction)) return at;
  return { index: at.index + (direction === 'back' ? -1 : 1), count: at.count };
}

export function isLast(at: SlidePosition): boolean {
  return at.index === at.count - 1;
}

export function primaryAction(at: SlidePosition): PrimaryAction {
  return isLast(at) ? 'finish' : 'next';
}

export function afterPrimary(at: SlidePosition): { readonly to: SlidePosition } | { readonly finished: true } {
  return isLast(at) ? { finished: true } : { to: go(at, 'forward') };
}

/** The arrow keys turn the page; any other key is not the slideshow's. */
export function arrowIntent(key: string): Direction | null {
  if (key === 'ArrowLeft') return 'back';
  return key === 'ArrowRight' ? 'forward' : null;
}
