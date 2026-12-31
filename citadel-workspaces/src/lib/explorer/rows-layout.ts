/**
 * Where every row, heading and tile of a list stands, worked out once per list and not per scroll,
 * and which of them a scrolled view can see. Only those are drawn, so a folder of five thousand
 * costs what a folder of thirty does. Pure.
 */
import type { ExplorerEntry } from './entries';

export interface LayoutLine {
  readonly top: number;
  readonly height: number;
  /** A date heading; null for a line of entries. */
  readonly heading: string | null;
  /** The entries on the line, as a half-open range of the list. Empty for a heading. */
  readonly from: number;
  readonly to: number;
  /** Every second line of a group is shaded, starting afresh under each heading. */
  readonly shaded: boolean;
}

export interface RowsLayout { readonly lines: readonly LayoutLine[]; readonly height: number }

export interface LayoutInput {
  readonly entries: readonly ExplorerEntry[];
  /** The heading an entry stands under; null for a list without headings. */
  readonly headingOf: ((entry: ExplorerEntry) => string) | null;
  /** Entries on one line: 1 in a list, as many as fit in the grid. */
  readonly across: number;
  readonly lineHeight: number;
  readonly headingHeight: number;
}

export function layoutRows({ entries, headingOf, across, lineHeight, headingHeight }: LayoutInput): RowsLayout {
  const lines: LayoutLine[] = [];
  let top: number = 0;
  let heading: string | null = null;
  let inGroup: number = 0;
  for (let i: number = 0; i < entries.length;) {
    const under: string | null = headingOf === null ? null : headingOf(entries[i]);
    if (under !== null && under !== heading) {
      lines.push({ top, height: headingHeight, heading: under, from: i, to: i, shaded: false });
      top += headingHeight;
      heading = under;
      inGroup = 0;
    }
    let to: number = i + 1;
    while (to < entries.length && to - i < across && (headingOf === null || headingOf(entries[to]) === under)) to += 1;
    lines.push({ top, height: lineHeight, heading: null, from: i, to, shaded: inGroup % 2 === 1 });
    top += lineHeight;
    inGroup += 1;
    i = to;
  }
  return { lines, height: top };
}

/** The first line whose foot is below `y`; the number of lines when none is. */
function lineAt(lines: readonly LayoutLine[], y: number): number {
  let low: number = 0;
  let high: number = lines.length;
  while (low < high) {
    const middle: number = (low + high) >> 1;
    if (lines[middle].top + lines[middle].height <= y) low = middle + 1; else high = middle;
  }
  return low;
}

export interface Seen { readonly from: number; readonly to: number }
/** Lines are drawn in runs of this many, so a scroll redraws once a run and not at every line. */
const RUN: number = 8;

/** The lines a view of `height` scrolled to `scroll` can see, and up to a run past each end. */
export function seenLines({ lines }: RowsLayout, scroll: number, height: number): Seen {
  const from: number = Math.floor(lineAt(lines, scroll) / RUN) * RUN;
  const to: number = Math.ceil((lineAt(lines, scroll + height) + 1) / RUN) * RUN;
  return { from: Math.max(0, from - RUN), to: Math.min(lines.length, to + RUN) };
}

/** The line an entry stands on. */
export function lineOf({ lines }: RowsLayout, index: number): LayoutLine | null {
  return lines.find((l: LayoutLine): boolean => index >= l.from && index < l.to) ?? null;
}

/** Where to scroll so that an entry is whole in view; unchanged when it already is. */
export function scrollToShow(layout: RowsLayout, index: number, scroll: number, height: number): number {
  const line: LayoutLine | null = lineOf(layout, index);
  if (line === null) return scroll;
  // The first entry brings its heading with it.
  if (index === 0) return 0;
  if (line.top < scroll) return line.top;
  return line.top + line.height > scroll + height ? line.top + line.height - height : scroll;
}

const MOVES: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown']);

/** Where the arrow keys lead from an entry; in the grid, up and down keep the column where the line is long enough. */
export function indexAfter(layout: RowsLayout, index: number, key: string, page: number): number | null {
  const count: number = layout.lines.reduce((n: number, l: LayoutLine): number => Math.max(n, l.to), 0);
  if (count === 0) return null;
  const within = (n: number): number => Math.max(0, Math.min(count - 1, n));
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (!MOVES.has(key)) return null;
  if (index < 0) return key === 'ArrowUp' || key === 'ArrowLeft' ? count - 1 : 0;
  if (key === 'ArrowLeft') return within(index - 1);
  if (key === 'ArrowRight') return within(index + 1);
  const steps: number | undefined = { ArrowUp: -1, ArrowDown: 1, PageUp: -page, PageDown: page }[key];
  if (steps === undefined) return null;
  const rows: readonly LayoutLine[] = layout.lines.filter((l: LayoutLine): boolean => l.heading === null);
  const at: number = rows.findIndex((l: LayoutLine): boolean => index >= l.from && index < l.to);
  const to: LayoutLine = rows[Math.max(0, Math.min(rows.length - 1, at + steps))];
  return Math.min(to.from + (index - rows[at].from), to.to - 1);
}
