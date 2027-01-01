/** The menus of a window of the desktop's own (Files, Apps), each row with what it does, as the same data an app's are. Pure. */
import type { BarMark, BarMenu, BarRow } from './bar-menus';

export interface OwnRow {
  readonly kind: 'row';
  readonly id: string;
  readonly label: string;
  readonly keys: readonly string[];
  readonly mark: BarMark;
  /** Why it cannot be done just now; null when it can. */
  readonly off: string | null;
  readonly run: () => void;
}
export type OwnItem = OwnRow | { readonly kind: 'line' } | { readonly kind: 'more'; readonly id: string; readonly label: string; readonly rows: readonly OwnItem[] };
export interface OwnMenu { readonly id: string; readonly label: string; readonly rows: readonly OwnItem[] }

export const LINE: OwnItem = { kind: 'line' };
/** Closing is the window's own, as in every app's menus. */
export const CLOSE: string = 'close';
export const row = (id: string, label: string, run: () => void, rest: Partial<Pick<OwnRow, 'keys' | 'mark' | 'off'>> = {}): OwnRow => ({ kind: 'row', id, label, keys: [], mark: 'none', off: null, ...rest, run });
export const closeRow: OwnRow = row(CLOSE, 'Close', (): void => undefined);

export function barMenusOf(menus: readonly OwnMenu[]): readonly BarMenu[] {
  return menus.map((m: OwnMenu): BarMenu => {
    const of = (r: OwnItem): BarRow => (r.kind === 'line' ? r : r.kind === 'more' ? { ...r, rows: r.rows.map(of) }
      : { kind: 'item', id: `app-${m.id}-${r.id}`, label: r.label, keys: r.keys, mark: r.mark, note: null, off: r.off, do: { kind: 'app', menu: m.id, row: r.id, role: r.id === CLOSE ? 'close' : null } });
    return { id: `app-${m.id}`, label: m.label, rows: m.rows.map(of) };
  });
}

/** What the row chosen does; null for one that is not there any more, or cannot be done. */
export function doneBy(menus: readonly OwnMenu[], menu: string, id: string): (() => void) | null {
  const find = (rows: readonly OwnItem[]): OwnRow | null => {
    for (const r of rows) {
      const found: OwnRow | null = r.kind === 'row' ? (r.id === id ? r : null) : r.kind === 'more' ? find(r.rows) : null;
      if (found !== null) return found;
    }
    return null;
  };
  const found: OwnRow | null = find(menus.find((m: OwnMenu): boolean => m.id === menu)?.rows ?? []);
  return found?.off === null ? found.run : null;
}
