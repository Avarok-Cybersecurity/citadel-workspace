/**
 * What a context menu and the table borders read from the editor (docs/edit-commands.md,
 * Tables): the link, image and table cell at the selection ("CDX"), and the body tables laid
 * out on a page ("CDF"). Sizes are the model's, in Pt100.
 */
import type { EditorPosition, PtRect } from './editor-commands';
import type { Pt100 } from './model-values';

/** A row's height rule: fits its content, at least a height, or exactly one. */
export type RowHeightRule =
  | { readonly kind: 'auto' }
  | { readonly kind: 'atLeast'; readonly height: Pt100 }
  | { readonly kind: 'exact'; readonly height: Pt100 };

/** A cell's place on its table's grid. */
export interface GridCell {
  readonly row: number;
  readonly col: number;
  readonly rowSpan: number;
  readonly colSpan: number;
}

/** A table's sizes and a position in it, for setColumnWidths and setRowHeight. */
export interface TableSizes {
  readonly at: EditorPosition;
  readonly columnWidths: readonly Pt100[];
  readonly rowHeights: readonly RowHeightRule[];
}

export interface ImageAtSelection {
  readonly from: EditorPosition;
  readonly to: EditorPosition;
  readonly contentId: string;
  readonly alt: string | null;
  readonly width: Pt100;
  readonly height: Pt100;
  /** The selection is exactly this image; otherwise it is beside a caret. */
  readonly selected: boolean;
}

export interface TableAtSelection {
  readonly cell: GridCell;
  readonly rows: number;
  readonly cols: number;
  /** The anchor's cell is another cell of the same table. */
  readonly canMerge: boolean;
  readonly sizes: TableSizes;
}

export interface EditorContext {
  /** The target of the link around the caret. */
  readonly link: string | null;
  readonly image: ImageAtSelection | null;
  readonly table: TableAtSelection | null;
}

/** A body table on a page: its sizes and its cells' boxes there, page space. */
export interface TableFrame {
  readonly sizes: TableSizes;
  readonly cells: readonly { readonly cell: GridCell; readonly rect: PtRect }[];
}

/** The narrowest column and the lowest row the editor accepts (cdoc-edit MIN_COLUMN_WIDTH, MIN_ROW_HEIGHT). */
export const MIN_COLUMN_WIDTH: Pt100 = 1800;
export const MIN_ROW_HEIGHT: Pt100 = 900;
