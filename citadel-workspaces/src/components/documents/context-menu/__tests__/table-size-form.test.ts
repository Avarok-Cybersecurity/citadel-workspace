/** The context menu's Column width and Row height forms: points in, a checked command out. */
import { describe, expect, it } from 'vitest';
import { MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT, type EditorPosition, type TableAtSelection } from '@/lib/cdoc/editor/controller';
import { columnWidthCommand, columnWidthOf, parsePoints, points, rowHeightCommand, rowRuleOf } from '../table-size-form';

const AT: EditorPosition = new Uint8Array([3]) as EditorPosition;
const TABLE: TableAtSelection = {
  cell: { row: 1, col: 1, rowSpan: 1, colSpan: 1 }, rows: 2, cols: 3, canMerge: false,
  sizes: { at: AT, columnWidths: [3000, 4550, 5000], rowHeights: [{ kind: 'auto' }, { kind: 'exact', height: 2400 }] },
};

describe('table size forms', () => {
  it('reads points as typed and refuses what is not a size or under the minimum', () => {
    expect(points(4550)).toBe('45.5');
    expect(parsePoints(' 72.25 ', MIN_COLUMN_WIDTH)).toEqual({ ok: true, size: 7225 });
    expect(parsePoints('', MIN_COLUMN_WIDTH)).toEqual({ ok: false, reason: 'Enter a size in points.' });
    expect(parsePoints('wide', MIN_COLUMN_WIDTH)).toEqual({ ok: false, reason: 'Enter a size in points.' });
    expect(parsePoints('17.99', MIN_COLUMN_WIDTH)).toEqual({ ok: false, reason: 'The smallest size is 18 pt.' });
  });

  it('sets the width of the selection’s column and keeps the others', () => {
    expect(columnWidthOf(TABLE)).toBe(4550);
    expect(columnWidthCommand(TABLE, 6000)).toEqual({ name: 'setColumnWidths', at: AT, widths: [3000, 6000, 5000] });
  });

  it('sets the selection’s row to fit its content, or to a checked height', () => {
    expect(rowRuleOf(TABLE)).toEqual({ kind: 'exact', height: 2400 });
    expect(rowHeightCommand(TABLE, 'auto', 'ignored')).toEqual({ ok: true, command: { name: 'setRowHeight', at: AT, row: 1, height: { kind: 'auto' } } });
    expect(rowHeightCommand(TABLE, 'atLeast', '30')).toEqual({ ok: true, command: { name: 'setRowHeight', at: AT, row: 1, height: { kind: 'atLeast', height: 3000 } } });
    expect(rowHeightCommand(TABLE, 'exact', '5')).toEqual({ ok: false, reason: `The smallest size is ${MIN_ROW_HEIGHT / 100} pt.` });
  });
});
