/**
 * Where a card that was just made stands. An icon that becomes a card keeps its corner, and every
 * other icon the place it has: only what the card covers moves aside, and comes back when the card
 * goes. A file kept elsewhere has no icon here, so its card goes where nothing has to move. Pure.
 */
import { pathElsewhere, type CardSize } from './desk-cards';
import { laidOut, NO_SPANS, pinned, roomBeside, type Grid, type Layout, type Spans } from './icon-grid';
import type { Cell, IconPlace } from './window-types';

const without = (spans: Spans, gone: (key: string) => boolean): Spans => new Map([...spans].filter(([key]: [string, CardSize]): boolean => !gone(key)));

/** `places`, and one for each card that has none; the same list when each has. */
export function settledCards(places: readonly IconPlace[], keys: readonly string[], grid: Grid, spans: Spans): readonly IconPlace[] {
  const placed: ReadonlySet<string> = new Set(places.map((p: IconPlace): string => p.key));
  const made: ReadonlySet<string> = new Set([...spans.keys()].filter((key: string): boolean => !placed.has(key) && keys.includes(key)));
  if (made.size === 0) return places;
  const icons: readonly string[] = keys.filter((key: string): boolean => !made.has(key) || pathElsewhere(key) === null);
  const before: Layout = laidOut(places, icons, grid, without(spans, (key: string): boolean => made.has(key)));
  const stands: IconPlace[] = [...made].map((key: string): IconPlace => ({ key, cell: before.get(key) ?? roomBeside(before, spans.get(key) as CardSize, grid, spans) }));
  return [...pinned(places, before, stands), ...places];
}

/** Where the icon of the card `key` is when it is one again; its own corner for a file kept elsewhere. */
export function iconCellOf(key: string, places: readonly IconPlace[], keys: readonly string[], grid: Grid, spans: Spans): Cell {
  const back: Spans = pathElsewhere(key) === null ? without(spans, (one: string): boolean => one === key) : spans;
  return laidOut(places, keys, grid, back.size === 0 ? NO_SPANS : back).get(key) as Cell;
}
