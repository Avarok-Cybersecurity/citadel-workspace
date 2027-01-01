/**
 * Selecting in a list, by mouse and by keys: one entry replaces what was selected, Ctrl or ⌘ adds
 * and takes away, Shift reaches from the entry the reach began at. Pure.
 */
export interface Selecting {
  readonly selected: ReadonlySet<string>;
  /** Where a Shift reach begins. */
  readonly anchor: string | null;
  /** The entry the keys act from. */
  readonly cursor: string | null;
}

export interface SelectHow { readonly toggle: boolean; readonly reach: boolean }

export const NOTHING_SELECTED: Selecting = { selected: new Set<string>(), anchor: null, cursor: null };

export function selectAt(now: Selecting, key: string, how: SelectHow, order: readonly string[]): Selecting {
  const start: number = now.anchor === null ? -1 : order.indexOf(now.anchor);
  const end: number = order.indexOf(key);
  if (how.reach && start >= 0 && end >= 0) {
    const reached: readonly string[] = order.slice(Math.min(start, end), Math.max(start, end) + 1);
    return { selected: new Set<string>(how.toggle ? [...now.selected, ...reached] : reached), anchor: now.anchor, cursor: key };
  }
  if (!how.toggle) return { selected: new Set<string>([key]), anchor: key, cursor: key };
  const selected: Set<string> = new Set(now.selected);
  if (!selected.delete(key)) selected.add(key);
  return { selected, anchor: key, cursor: key };
}
