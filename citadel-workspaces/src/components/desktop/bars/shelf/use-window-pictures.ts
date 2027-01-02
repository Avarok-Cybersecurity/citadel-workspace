/**
 * The pictures the Shelf holds of the desktop's windows, kept in this component's memory and
 * nowhere else. One is taken when a window is left (another comes in front, or it is put away)
 * and once when the desktop has rested a moment with a window that has none (the one in front
 * first, then the others, one after another, each tried once); never on a timer that repeats, never while someone else sees the desktop. A window that closes takes its picture
 * with it, and so does the Shelf when it goes. The rules are lib/desktop/bars/window-pictures.ts;
 * what touches the page is the taker it is handed.
 */
import { useCallback, useEffect, useReducer, useRef, type MutableRefObject } from 'react';
import { canBePictured, emptied, leftBehind, onlyOf, pictureFor, withPicture, type Change, type PictureLimits, type PictureTaker, type Pictures } from '@/lib/desktop/bars/window-pictures';

export interface PicturesAsked {
  /** The open windows' ids. */
  readonly open: readonly number[];
  readonly front: number | null;
  /** Someone else sees this desktop (lib/desktop/seen-by-others.ts). */
  readonly seen: boolean;
  readonly limits: PictureLimits;
  /** How long after a window is left its picture is taken, so the change is painted first; and how long a window rests in front before its first one. */
  readonly leaveMs: number;
  readonly restMs: number;
}

export function useWindowPictures<E, P>(taker: PictureTaker<E, P>, asked: PicturesAsked): (id: number) => P | null {
  const { open, front, seen, limits, leaveMs, restMs } = asked;
  const held: MutableRefObject<Pictures<P>> = useRef<Pictures<P>>([]);
  const live: MutableRefObject<{ readonly open: ReadonlySet<number>; readonly seen: boolean; readonly mounted: boolean }> = useRef({ open: new Set<number>(open), seen, mounted: true });
  const was: MutableRefObject<number | null> = useRef<number | null>(front);
  /** The windows behind the front one that were already tried at rest: each is tried once, and again only after someone else has looked. */
  const tried: MutableRefObject<Set<number>> = useRef<Set<number>>(new Set<number>());
  const [, drawn] = useReducer((n: number): number => n + 1, 0);
  const openKey: string = open.join(',');
  live.current = { open: new Set<number>(open), seen, mounted: live.current.mounted };

  const apply: (change: Change<P>) => void = useCallback((change: Change<P>): void => {
    held.current = change.held;
    change.dropped.forEach(taker.free);
    if (live.current.mounted) drawn();
  }, [taker]);

  const photograph: (id: number) => Promise<void> = useCallback(async (id: number): Promise<void> => {
    if (live.current.seen || !live.current.open.has(id)) return;
    const window: E | null = taker.find(id);
    if (window === null) return;
    if (!canBePictured(taker.holds(window), limits)) {
      // What it showed before is no longer what it is: its card stands instead of an old picture.
      if (pictureFor(held.current, id) !== null) apply(onlyOf(held.current, new Set<number>([...live.current.open].filter((other: number): boolean => other !== id))));
      return;
    }
    const picture: P | null = await taker.take(window, limits);
    if (picture === null) return;
    // While it was being made the window may have closed, the Shelf gone, or someone begun to look.
    if (!live.current.mounted || live.current.seen || !live.current.open.has(id)) { taker.free(picture); return; }
    apply(withPicture(held.current, { id, picture }, limits.most));
  }, [taker, limits, apply]);

  useEffect((): void => {
    if (seen) tried.current.clear();
    if (seen && held.current.length > 0) apply(emptied(held.current));
  }, [seen, apply]);

  useEffect((): void => {
    tried.current.forEach((id: number): void => { if (!live.current.open.has(id)) tried.current.delete(id); });
    const gone: Change<P> = onlyOf(held.current, live.current.open);
    if (gone.dropped.length > 0) apply(gone);
  // `openKey`: the windows by id; the set itself is new at every render.
  }, [openKey, apply]);

  useEffect((): (() => void) => {
    const left: number | null = leftBehind(was.current, front, live.current.open);
    was.current = front;
    const timers: number[] = [];
    if (!seen && left !== null) timers.push(window.setTimeout((): void => { void photograph(left); }, leaveMs));
    const rested = async (): Promise<void> => {
      if (front !== null && pictureFor(held.current, front) === null) await photograph(front);
      for (const id of [...live.current.open]) {
        if (was.current !== front) return;
        if (id === front || tried.current.has(id) || pictureFor(held.current, id) !== null) continue;
        tried.current.add(id);
        await photograph(id);
      }
    };
    if (!seen) timers.push(window.setTimeout((): void => { void rested(); }, restMs));
    return (): void => timers.forEach((timer: number): void => window.clearTimeout(timer));
  }, [front, seen, leaveMs, restMs, photograph]);

  useEffect((): (() => void) => {
    live.current = { ...live.current, mounted: true };
    return (): void => {
      live.current = { ...live.current, mounted: false };
      held.current.forEach((one: Pictures<P>[number]): void => taker.free(one.picture));
      held.current = [];
    };
  }, [taker]);

  return useCallback((id: number): P | null => pictureFor(held.current, id), []);
}
