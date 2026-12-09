/**
 * Every item the document's context menu can show, by context: the clipboard always, the link
 * and comment entries, the table's entries inside a table and the image's on an image. This is
 * the one definition (DocsContextMenu only renders it): each item says what it does and, when it
 * cannot act now, why, which the menu shows in place of a silent no-op.
 */
import type { LucideIcon } from 'lucide-react';
import {
  ClipboardPaste, ClipboardType, Columns2, Copy, Crop, Grid2x2X, ImageMinus, ImageUp, Link, MessageSquarePlus, MoveHorizontal, MoveVertical,
  Scissors, SquareSplitHorizontal, TableCellsMerge, TextQuote, Trash2, Unlink, Rows2,
} from 'lucide-react';
import type { EditorCommand, EditorContext, SelectionText } from '@/lib/cdoc/editor/controller';
import { CLIPBOARD_KEYS, hasSelection, NOTHING_SELECTED } from '../ribbon/clipboard';
import { COMMENT_NEEDS_AUTHOR } from '../ribbon/form-fields';
import type { ClipboardAccess } from '../ribbon/ribbon-environment';
import type { Shortcut } from '../ribbon/RibbonButton';

export type MenuDialog = 'link' | 'comment' | 'imageAlt' | 'columnWidth' | 'rowHeight';
export type ClipboardAct = 'cut' | 'copy' | 'paste' | 'pastePlain';

export type MenuAct =
  | { readonly kind: 'command'; readonly command: EditorCommand; readonly what: string }
  | { readonly kind: 'clipboard'; readonly operation: ClipboardAct }
  | { readonly kind: 'dialog'; readonly dialog: MenuDialog }
  /** Acts on the image at the selection, selecting it first. */
  | { readonly kind: 'image'; readonly operation: 'replace' | 'delete' | 'crop' | 'resetCrop' };

export interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly shortcut: Shortcut | null;
  /** Why it cannot act now, or null when it can. */
  readonly unavailable: string | null;
  readonly act: MenuAct;
}

export interface MenuSection {
  readonly id: 'clipboard' | 'link' | 'comment' | 'table' | 'image';
  readonly label: string;
  readonly items: readonly MenuItem[];
}

export interface MenuInput {
  readonly context: EditorContext;
  readonly selection: SelectionText;
  /** Why nothing can be changed now (no right to edit, still opening, composing), or null. */
  readonly editReason: string | null;
  /** Why the document cannot even be read from now, or null. */
  readonly readReason: string | null;
  readonly clipboard: ClipboardAccess;
  readonly commentAuthor: string | null;
  /** Why this document takes no pictures, or null. */
  readonly pictures: string | null;
}

export const NOT_MERGEABLE: string = 'Select from one cell to another to merge them.';
export const NOT_MERGED: string = 'This cell is not merged.';
export const NOT_CROPPED: string = 'This picture is not cropped.';

function item(id: string, label: string, icon: LucideIcon, act: MenuAct, unavailable: string | null, shortcut: Shortcut | null): MenuItem {
  return { id, label, icon, act, unavailable, shortcut };
}

function command(id: string, label: string, icon: LucideIcon, c: EditorCommand, what: string, unavailable: string | null): MenuItem {
  return item(id, label, icon, { kind: 'command', command: c, what }, unavailable, null);
}

function clipboardSection({ selection, editReason, readReason, clipboard }: MenuInput): MenuSection {
  const nothing: string | null = hasSelection(selection) ? null : NOTHING_SELECTED;
  const paste: string | null = editReason ?? clipboard.read;
  return {
    id: 'clipboard', label: 'Clipboard', items: [
      item('cut', 'Cut', Scissors, { kind: 'clipboard', operation: 'cut' }, editReason ?? clipboard.write ?? nothing, { key: CLIPBOARD_KEYS.cut }),
      item('copy', 'Copy', Copy, { kind: 'clipboard', operation: 'copy' }, readReason ?? clipboard.write ?? nothing, { key: CLIPBOARD_KEYS.copy }),
      item('paste', 'Paste', ClipboardPaste, { kind: 'clipboard', operation: 'paste' }, paste, { key: CLIPBOARD_KEYS.paste }),
      item('paste-plain', 'Paste as plain text', ClipboardType, { kind: 'clipboard', operation: 'pastePlain' }, paste, null),
    ],
  };
}

function linkSection({ context, editReason }: MenuInput): MenuSection {
  const dialog: MenuAct = { kind: 'dialog', dialog: 'link' };
  const items: MenuItem[] = context.link === null
    ? [item('link-add', 'Add link…', Link, dialog, editReason, { key: 'K' })]
    : [
      item('link-edit', 'Edit link…', Link, dialog, editReason, { key: 'K' }),
      command('link-remove', 'Remove link', Unlink, { name: 'removeLink' }, 'remove the link', editReason),
    ];
  return { id: 'link', label: 'Link', items };
}

function tableSection({ context, editReason }: MenuInput): MenuSection | null {
  const table: EditorContext['table'] = context.table;
  if (table === null) return null;
  const r: string | null = editReason;
  const merged: boolean = table.cell.rowSpan > 1 || table.cell.colSpan > 1;
  return {
    id: 'table', label: 'Table', items: [
      command('row-above', 'Insert row above', Rows2, { name: 'insertRowAbove' }, 'insert the row', r),
      command('row-below', 'Insert row below', Rows2, { name: 'insertRowBelow' }, 'insert the row', r),
      command('column-left', 'Insert column left', Columns2, { name: 'insertColumnLeft' }, 'insert the column', r),
      command('column-right', 'Insert column right', Columns2, { name: 'insertColumnRight' }, 'insert the column', r),
      command('row-delete', 'Delete row', Trash2, { name: 'deleteRow' }, 'delete the row', r),
      command('column-delete', 'Delete column', Trash2, { name: 'deleteColumn' }, 'delete the column', r),
      command('table-delete', 'Delete table', Grid2x2X, { name: 'deleteTable' }, 'delete the table', r),
      command('cells-merge', 'Merge cells', TableCellsMerge, { name: 'mergeCells' }, 'merge the cells', r ?? (table.canMerge ? null : NOT_MERGEABLE)),
      command('cell-split', 'Split cell', SquareSplitHorizontal, { name: 'splitCell' }, 'split the cell', r ?? (merged ? null : NOT_MERGED)),
      item('column-width', 'Column width…', MoveHorizontal, { kind: 'dialog', dialog: 'columnWidth' }, r, null),
      item('row-height', 'Row height…', MoveVertical, { kind: 'dialog', dialog: 'rowHeight' }, r, null),
    ],
  };
}

function imageSection({ context, editReason, pictures }: MenuInput): MenuSection | null {
  if (context.image === null) return null;
  return {
    id: 'image', label: 'Image', items: [
      item('image-replace', 'Replace image…', ImageUp, { kind: 'image', operation: 'replace' }, editReason ?? pictures, null),
      item('image-alt', 'Alt text…', TextQuote, { kind: 'dialog', dialog: 'imageAlt' }, editReason, null),
      item('image-crop', 'Crop', Crop, { kind: 'image', operation: 'crop' }, editReason, null),
      item('image-reset-crop', 'Reset crop', Crop, { kind: 'image', operation: 'resetCrop' }, editReason ?? (context.image.crop === null ? NOT_CROPPED : null), null),
      item('image-delete', 'Delete image', ImageMinus, { kind: 'image', operation: 'delete' }, editReason, null),
    ],
  };
}

/** The menu's sections for `input`, in the order they are shown. */
export function menuSections(input: MenuInput): readonly MenuSection[] {
  const comment: MenuSection = {
    id: 'comment', label: 'Comment', items: [
      item('comment', 'New comment…', MessageSquarePlus, { kind: 'dialog', dialog: 'comment' }, input.editReason ?? (input.commentAuthor === null ? COMMENT_NEEDS_AUTHOR : null), null),
    ],
  };
  const sections: readonly (MenuSection | null)[] = [clipboardSection(input), imageSection(input), tableSection(input), linkSection(input), comment];
  return sections.filter((s: MenuSection | null): s is MenuSection => s !== null);
}
