/**
 * The context menu's Column width and Row height, the keyboard's way to resize what the table
 * borders resize by dragging: points as typed, read and checked against the editor's minimums,
 * and the one command each becomes.
 */
import { MIN_ROW_HEIGHT, type EditorCommand, type RowHeightRule, type TableAtSelection } from '@/lib/cdoc/editor/controller';
import type { Pt100 } from '@/lib/cdoc/editor/model-values';

export type RowRuleKind = RowHeightRule['kind'];

export const ROW_RULES: readonly { readonly value: RowRuleKind; readonly label: string }[] = [
  { value: 'auto', label: 'Fits its content' },
  { value: 'atLeast', label: 'At least' },
  { value: 'exact', label: 'Exactly' },
];

/** Pt100 as the points a person reads and types. */
export function points(size: Pt100): string {
  return String(size / 100);
}

/** What `text` is in Pt100, or why it is not a size of at least `min`. */
export function parsePoints(text: string, min: Pt100): { readonly ok: true; readonly size: Pt100 } | { readonly ok: false; readonly reason: string } {
  const value: number = Number(text.trim());
  if (text.trim() === '' || !Number.isFinite(value)) return { ok: false, reason: 'Enter a size in points.' };
  const size: Pt100 = Math.round(value * 100);
  if (size < min) return { ok: false, reason: `The smallest size is ${points(min)} pt.` };
  return { ok: true, size };
}

/** The grid column the selection's cell starts in, and its width. */
export function columnWidthOf(table: TableAtSelection): Pt100 {
  return table.sizes.columnWidths[table.cell.col];
}

export function columnWidthCommand(table: TableAtSelection, width: Pt100): EditorCommand {
  const widths: Pt100[] = [...table.sizes.columnWidths];
  widths[table.cell.col] = width;
  return { name: 'setColumnWidths', at: table.sizes.at, widths };
}

export function rowRuleOf(table: TableAtSelection): RowHeightRule {
  return table.sizes.rowHeights[table.cell.row];
}

export type RowForm = { readonly ok: true; readonly command: EditorCommand } | { readonly ok: false; readonly reason: string };

export function rowHeightCommand(table: TableAtSelection, kind: RowRuleKind, text: string): RowForm {
  const row: number = table.cell.row;
  if (kind === 'auto') return { ok: true, command: { name: 'setRowHeight', at: table.sizes.at, row, height: { kind } } };
  const parsed: ReturnType<typeof parsePoints> = parsePoints(text, MIN_ROW_HEIGHT);
  if (!parsed.ok) return parsed;
  return { ok: true, command: { name: 'setRowHeight', at: table.sizes.at, row, height: { kind, height: parsed.size } } };
}
