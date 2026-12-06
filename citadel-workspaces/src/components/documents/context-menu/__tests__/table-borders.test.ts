/** Table borders from a frame, and what a drag of one makes of the table's sizes. */
import { describe, expect, it } from 'vitest';
import { MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT, type EditorPosition, type RowHeightRule, type TableFrame } from '@/lib/cdoc/editor/controller';
import { bordersOf, columnWidthsAfter, resizeCommand, rowHeightAfter } from '../../page-view/table-borders';

const AT: EditorPosition = new Uint8Array([1, 2]) as EditorPosition;

/** A 2×2 table of 100 pt columns and 20 pt rows at (1000, 2000), drawn at `scale` times its model width. */
function frame(scale: number, rows: readonly RowHeightRule[]): TableFrame {
  const w: number = 10000 * scale;
  const cell = (row: number, col: number): TableFrame['cells'][number] => ({
    cell: { row, col, rowSpan: 1, colSpan: 1 }, rect: { x: 1000 + col * w, y: 2000 + row * 2000, width: w, height: 2000 },
  });
  return { sizes: { at: AT, columnWidths: [10000, 10000], rowHeights: rows }, cells: [cell(0, 0), cell(0, 1), cell(1, 0), cell(1, 1)] };
}

const AUTO: readonly RowHeightRule[] = [{ kind: 'auto' }, { kind: 'auto' }];

describe('table borders', () => {
  it('finds each column’s right border and each row’s bottom border across the table', () => {
    expect(bordersOf(frame(1, AUTO))).toEqual([
      { kind: 'column', index: 0, at: 11000, from: 2000, to: 6000 },
      { kind: 'column', index: 1, at: 21000, from: 2000, to: 6000 },
      { kind: 'row', index: 0, at: 4000, from: 1000, to: 21000 },
      { kind: 'row', index: 1, at: 6000, from: 1000, to: 21000 },
    ]);
  });

  it('a merged cell ends at the border of the last column it spans, so no border runs through it', () => {
    const f: TableFrame = frame(1, AUTO);
    const merged: TableFrame = { ...f, cells: [{ cell: { row: 0, col: 0, rowSpan: 1, colSpan: 2 }, rect: { x: 1000, y: 2000, width: 20000, height: 2000 } }, f.cells[2], f.cells[3]] };
    const column0: ReturnType<typeof bordersOf>[number] | undefined = bordersOf(merged).find((b) => b.kind === 'column' && b.index === 0);
    expect(column0).toEqual({ kind: 'column', index: 0, at: 11000, from: 4000, to: 6000 });
  });

  it('dragging a column border trades width with the next column, in the model’s units', () => {
    expect(columnWidthsAfter(frame(1, AUTO), 0, 1500)).toEqual([11500, 8500]);
    // Drawn at half its model width: a 15 pt drag is 30 pt of model.
    expect(columnWidthsAfter(frame(0.5, AUTO), 0, 1500)).toEqual([13000, 7000]);
  });

  it('no column goes below the minimum, whichever way the border is dragged', () => {
    expect(columnWidthsAfter(frame(1, AUTO), 0, -50000)).toEqual([MIN_COLUMN_WIDTH, 20000 - MIN_COLUMN_WIDTH]);
    expect(columnWidthsAfter(frame(1, AUTO), 0, 50000)).toEqual([20000 - MIN_COLUMN_WIDTH, MIN_COLUMN_WIDTH]);
    // The last column alone grows, and shrinks only to the minimum.
    expect(columnWidthsAfter(frame(1, AUTO), 1, 3000)).toEqual([10000, 13000]);
    expect(columnWidthsAfter(frame(1, AUTO), 1, -50000)).toEqual([10000, MIN_COLUMN_WIDTH]);
  });

  it('dragging a row border sets the row at least as tall as drawn plus the drag; an exact row stays exact', () => {
    expect(rowHeightAfter(frame(1, AUTO), 0, 500)).toEqual({ kind: 'atLeast', height: 2500 });
    expect(rowHeightAfter(frame(1, [{ kind: 'exact', height: 2000 }, { kind: 'auto' }]), 0, 500)).toEqual({ kind: 'exact', height: 2500 });
    expect(rowHeightAfter(frame(1, AUTO), 1, -5000)).toEqual({ kind: 'atLeast', height: MIN_ROW_HEIGHT });
  });

  it('a drag is one command at the table', () => {
    const f: TableFrame = frame(1, AUTO);
    const [column, , row] = bordersOf(f);
    expect(resizeCommand(f, column, 1000)).toEqual({ name: 'setColumnWidths', at: AT, widths: [11000, 9000] });
    expect(resizeCommand(f, row, 1000)).toEqual({ name: 'setRowHeight', at: AT, row: 0, height: { kind: 'atLeast', height: 3000 } });
  });
});
