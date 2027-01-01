/**
 * How a loader's mark leaves, and how the next one takes over from it.
 *
 * A mark that is taken off the page leaves a still of itself that fades from the opacity it had
 * reached: a load that ends while the mark is still fading in turns round there, and never jumps.
 * The mark index.html paints before the bundle has run (FIRST_PAINT_ID) stands on the page in the
 * same way. A full-screen loader that begins while either stands goes on from its opacity instead
 * of starting from nothing again.
 */
export const FIRST_PAINT_ID: string = 'first-paint-mark';
const STILL: string = 'conduit-still';
const LEAVE_MS: number = 260;
/** Below this nobody has seen it yet. */
const SEEN: number = 0.04;

const opacityOf = (el: HTMLElement): number => Number(getComputedStyle(el).opacity);

function fadeOut(el: HTMLElement, from: number): void {
  el.animate([{ opacity: from }, { opacity: 0 }], { duration: LEAVE_MS, easing: 'ease-out', fill: 'forwards' }).onfinish = (): void => el.remove();
}

function standing(): HTMLElement[] {
  const first: HTMLElement | null = document.getElementById(FIRST_PAINT_ID);
  return [...(first === null ? [] : [first]), ...document.querySelectorAll<HTMLElement>(`.${STILL}`)];
}

/** Called while `mark` is still on the page and about to be taken off it. */
export function markLeaves(mark: HTMLElement): void {
  const opacity: number = opacityOf(mark);
  if (!(opacity > SEEN)) return;
  const at: DOMRect = mark.getBoundingClientRect();
  const still: HTMLElement = mark.cloneNode(true) as HTMLElement;
  still.classList.add(STILL);
  Object.assign(still.style, { left: `${at.left}px`, top: `${at.top}px` });
  document.body.append(still);
  fadeOut(still, opacity);
}

/** Called when `mark` has been put on the page as a full-screen loader: it goes on from the one standing there. */
export function markTakesOver(mark: HTMLElement): void {
  const before: HTMLElement[] = standing();
  const opacity: number = Math.max(0, ...before.map(opacityOf));
  before.forEach((el: HTMLElement): void => el.remove());
  if (!(opacity > SEEN)) return;
  mark.style.setProperty('--arrive-from', String(opacity));
  mark.dataset.goesOn = '';
}

/** The app has drawn something that is not a loader: the first paint's mark fades from where it is. */
export function firstPaintLeaves(): void {
  const first: HTMLElement | null = document.getElementById(FIRST_PAINT_ID);
  if (first === null) return;
  const opacity: number = opacityOf(first);
  if (opacity > SEEN) fadeOut(first, opacity);
  else first.remove();
}
