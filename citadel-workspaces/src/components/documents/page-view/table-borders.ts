/**
 * Where a table's column and row borders are on a page, read from its cells' boxes (the
 * editor's table frames), and what dragging one makes of the table's sizes. Pure: page space in,
 * a SetColumnWidths or SetRowHeight command out. Column widths are the model's, which the layout
 * scales to the table's width, so a drag converts by the drawn width over the model's; row
 * heights are drawn as set. Nothing goes below the editor's minimum sizes.
 */
import type { EditorCommand, RowHeightRule, TableFrame } from '@/lib/cdoc/editor/controller';
import { MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT } from '@/lib/cdoc/editor/controller';

/** A border a drag can move: `index` is the column (or row) it ends, `at` where it is, `from`..`to` its extent. */
export interface TableBorder {
  readonly kind: 'column' | 'row';
  readonly index: number;
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

interface Span {
  readonly at: number;
  readonly from: number;
  readonly to: number;
}

function merge(found: Map<number, Span>, index: number, at: number, from: number, to: number): void {
  const had: Span | undefined = found.get(index);
  found.set(index, had === undefined ? { at, from, to } : { at: Math.max(had.at, at), from: Math.min(had.from, from), to: Math.max(had.to, to) });
}

/** Each column's right border and each row's bottom border that some cell of `frame` ends at on this page. */
export function bordersOf(frame: TableFrame): readonly TableBorder[] {
  const columns: Map<number, Span> = new Map<number, Span>();
  const rows: Map<number, Span> = new Map<number, Span>();
  for (const { cell, rect } of frame.cells) {
    merge(columns, cell.col + cell.colSpan - 1, rect.x + rect.width, rect.y, rect.y + rect.height);
    merge(rows, cell.row + cell.rowSpan - 1, rect.y + rect.height, rect.x, rect.x + rect.width);
  }
  const of = (kind: TableBorder['kind'], spans: Map<number, Span>): TableBorder[] =>
    [...spans.entries()].sort((a: [number, Span], b: [number, Span]): number => a[0] - b[0]).map(([index, s]: [number, Span]): TableBorder => ({ kind, index, ...s }));
  return [...of('column', columns), ...of('row', rows)];
}

/** How wide the table is drawn and how wide its model says, Pt100; equal for a table at its own width. */
function scaleOf(frame: TableFrame): number {
  const left: number = Math.min(...frame.cells.map((c: TableFrame['cells'][number]): number => c.rect.x));
  const right: number = Math.max(...frame.cells.map((c: TableFrame['cells'][number]): number => c.rect.x + c.rect.width));
  const model: number = frame.sizes.columnWidths.reduce((a: number, b: number): number => a + b, 0);
  return model > 0 && right > left ? (right - left) / model : 1;
}

/** Column `index`'s right border moved by `delta` (page space): it and its right neighbour trade width; the last column alone grows or shrinks. */
export function columnWidthsAfter(frame: TableFrame, index: number, delta: number): readonly number[] {
  const widths: number[] = [...frame.sizes.columnWidths];
  const d: number = Math.round(delta / scaleOf(frame));
  const next: number | undefined = widths[index + 1];
  const low: number = MIN_COLUMN_WIDTH - widths[index];
  const high: number = next === undefined ? Number.POSITIVE_INFINITY : next - MIN_COLUMN_WIDTH;
  const moved: number = Math.min(Math.max(d, low), Math.max(low, high));
  widths[index] += moved;
  if (next !== undefined) widths[index + 1] = next - moved;
  return widths;
}

/** Row `index`'s new height rule for its bottom border moved by `delta`: as tall as drawn plus the drag, at least the minimum; an exact rule stays exact. */
export function rowHeightAfter(frame: TableFrame, index: number, delta: number): RowHeightRule {
  const tops: number[] = frame.cells.filter((c: TableFrame['cells'][number]): boolean => c.cell.row === index).map((c: TableFrame['cells'][number]): number => c.rect.y);
  const bottom: number | undefined = bordersOf(frame).find((b: TableBorder): boolean => b.kind === 'row' && b.index === index)?.at;
  const drawn: number = tops.length === 0 || bottom === undefined ? MIN_ROW_HEIGHT : bottom - Math.min(...tops);
  const height: number = Math.max(MIN_ROW_HEIGHT, Math.round(drawn + delta));
  return frame.sizes.rowHeights[index]?.kind === 'exact' ? { kind: 'exact', height } : { kind: 'atLeast', height };
}

/** The command a drag of `border` by `delta` (page space) sends. */
export function resizeCommand(frame: TableFrame, border: TableBorder, delta: number): EditorCommand {
  return border.kind === 'column'
    ? { name: 'setColumnWidths', at: frame.sizes.at, widths: columnWidthsAfter(frame, border.index, delta) }
    : { name: 'setRowHeight', at: frame.sizes.at, row: border.index, height: rowHeightAfter(frame, border.index, delta) };
}
