/**
 * What changes place in a bar moves there: a suspended app from where its window stood to the
 * clock, a resumed one back among the windows (lib/desktop/bars/slides.ts decides which box and
 * from where). A bar only marks its boxes (`slideMark`); this reads where they stand when the
 * desktop's windows or suspended apps change, before and after the bar is drawn again, and
 * starts the movement before the frame is painted.
 * Only transform and opacity move (parts.css), so nothing is laid out again for it.
 */
import { useLayoutEffect, useRef, type MutableRefObject, type RefObject } from 'react';
import { SLIDE_FROM, slides, type Gone, type Place, type PlaceKind } from '@/lib/desktop/bars/slides';
import type { DeskWindow } from '@/lib/desktop/window-types';
import { useDeskPorts, type ClockPort } from '../../desk-ports';
import type { DeskChromeProps } from '../../looks/desk-look';
import type { SuspendedBox } from '../../use-app-windows';

export interface SlideMark { readonly 'data-slide': PlaceKind; readonly 'data-ids': string }
/** On a box of a bar: the windows, or the suspended apps, it stands for. */
export const slideMark = (kind: PlaceKind, ids: readonly (string | number)[]): SlideMark => ({ 'data-slide': kind, 'data-ids': JSON.stringify(ids.map(String)) });

interface Drawn { readonly boxes: readonly HTMLElement[]; readonly places: readonly Place[] }
/** The marked boxes of the bar drawn in `root`, and where they stand; null where no bar is drawn. */
function drawn(root: HTMLElement | null): Drawn | null {
  if (root === null || root.querySelector('.sb') === null) return null;
  const boxes: HTMLElement[] = [...root.querySelectorAll<HTMLElement>('.sb [data-slide]')];
  return { boxes, places: boxes.map((box: HTMLElement): Place => ({ kind: box.dataset.slide as PlaceKind, ids: JSON.parse(box.dataset.ids ?? '[]') as string[], left: box.getBoundingClientRect().left })) };
}

function arrive(box: HTMLElement, from: number | null): void {
  box.removeAttribute('data-came');
  // Read, so a box that moved before starts again.
  void box.offsetWidth;
  box.style.setProperty(SLIDE_FROM, `${from ?? 0}px`);
  box.dataset.came = from === null ? 'appear' : 'slide';
}

/** `root`: the desktop the bar is drawn in. */
export function useSlides(root: RefObject<HTMLElement>, { state, strip, suspended }: DeskChromeProps): void {
  const clock: ClockPort = useDeskPorts().clock;
  const desk: string = strip.current;
  // What can change place: this desktop's windows and its suspended apps. Nothing else starts a movement.
  const key: string = JSON.stringify([desk, state.windows.map((w: DeskWindow): number => w.id), suspended.boxes.map((b: SuspendedBox): string => b.entry.id)]);
  const seen: MutableRefObject<{ readonly key: string; readonly desk: string } | null> = useRef<{ readonly key: string; readonly desk: string } | null>(null);
  const before: MutableRefObject<readonly Place[] | null> = useRef<readonly Place[] | null>(null);
  const gone: MutableRefObject<readonly Gone[]> = useRef<readonly Gone[]>([]);
  // Read while the bar is still drawn as it was: where its boxes stand now (a font that arrived, a name that
  // grew) and not where they stood when something last changed. Another desktop's windows did not come from
  // anywhere, and neither did a bar's when it was first drawn: null is "nothing moves".
  if (seen.current?.key !== key) {
    before.current = seen.current?.desk === desk ? drawn(root.current)?.places ?? null : null;
    if (seen.current?.desk !== desk) gone.current = [];
    seen.current = { key, desk };
  }
  useLayoutEffect((): void => {
    const was: readonly Place[] | null = before.current;
    const now: Drawn | null = drawn(root.current);
    before.current = null;
    if (was === null || now === null) return;
    const moved: ReturnType<typeof slides> = slides(was, now.places, gone.current, clock.now());
    gone.current = moved.gone;
    for (const { place, from } of moved.arrivals) arrive(now.boxes[place], from);
  }, [root, clock, key]);
}
