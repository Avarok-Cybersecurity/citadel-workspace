/**
 * The context menu's one item definition: which sections show where, in order, and that every
 * item that cannot act carries the reason the menu shows instead of doing nothing.
 */
import { describe, expect, it } from 'vitest';
import type { EditorContext, EditorPosition, ImageAtSelection, TableAtSelection } from '@/lib/cdoc/editor/controller';
import { NOTHING_SELECTED } from '../../ribbon/clipboard';
import { COMMENT_NEEDS_AUTHOR } from '../../ribbon/form-fields';
import { menuSections, NOT_MERGEABLE, NOT_MERGED, type MenuInput, type MenuItem, type MenuSection } from '../menu-items';

const P: EditorPosition = new Uint8Array([0]) as EditorPosition;
const PLAIN: EditorContext = { link: null, image: null, table: null };
const IMAGE: ImageAtSelection = { from: P, to: P, contentId: 'c1', alt: null, width: 100, height: 100, crop: null, selected: true };
const TABLE: TableAtSelection = {
  cell: { row: 0, col: 0, rowSpan: 1, colSpan: 1 }, rows: 2, cols: 2, canMerge: false,
  sizes: { at: P, columnWidths: [5000, 5000], rowHeights: [{ kind: 'auto' }, { kind: 'auto' }] },
};

function input(overrides: Partial<MenuInput>): MenuInput {
  return {
    context: PLAIN, selection: { complete: true, text: 'word' }, editReason: null, readReason: null,
    clipboard: { read: null, write: null }, commentAuthor: 'Ada', pictures: null, ...overrides,
  };
}

const ids = (sections: readonly MenuSection[]): string[] => sections.flatMap((s: MenuSection) => s.items.map((i: MenuItem) => i.id));
const find = (sections: readonly MenuSection[], id: string): MenuItem => {
  const hit: MenuItem | undefined = sections.flatMap((s: MenuSection) => s.items).find((i: MenuItem) => i.id === id);
  if (hit === undefined) throw new Error(`no item ${id}`);
  return hit;
};

describe('the context menu’s items', () => {
  it('in text: the clipboard, Add link and New comment, all available', () => {
    const sections: readonly MenuSection[] = menuSections(input({}));
    expect(sections.map((s: MenuSection) => s.id)).toEqual(['clipboard', 'link', 'comment']);
    expect(ids(sections)).toEqual(['cut', 'copy', 'paste', 'paste-plain', 'link-add', 'comment']);
    expect(sections.flatMap((s: MenuSection) => s.items).every((i: MenuItem) => i.unavailable === null)).toBe(true);
  });

  it('on a link: Edit link and Remove link instead of Add link', () => {
    expect(ids(menuSections(input({ context: { ...PLAIN, link: 'https://example.com/' } })))).toEqual(
      ['cut', 'copy', 'paste', 'paste-plain', 'link-edit', 'link-remove', 'comment'],
    );
  });

  it('on a picture, inside a table: the picture’s and the table’s items, before the link’s', () => {
    const sections: readonly MenuSection[] = menuSections(input({ context: { link: null, image: IMAGE, table: TABLE } }));
    expect(sections.map((s: MenuSection) => s.id)).toEqual(['clipboard', 'image', 'table', 'link', 'comment']);
    expect(sections[1].items.map((i: MenuItem) => i.id)).toEqual(['image-replace', 'image-alt', 'image-crop', 'image-reset-crop', 'image-delete']);
    expect(sections[2].items.map((i: MenuItem) => i.id)).toEqual([
      'row-above', 'row-below', 'column-left', 'column-right', 'row-delete', 'column-delete', 'table-delete', 'cells-merge', 'cell-split', 'column-width', 'row-height',
    ]);
  });

  it('says why Merge and Split cannot act, and lets them when they can', () => {
    const one: readonly MenuSection[] = menuSections(input({ context: { ...PLAIN, table: TABLE } }));
    expect(find(one, 'cells-merge').unavailable).toBe(NOT_MERGEABLE);
    expect(find(one, 'cell-split').unavailable).toBe(NOT_MERGED);
    const merged: readonly MenuSection[] = menuSections(input({ context: { ...PLAIN, table: { ...TABLE, canMerge: true, cell: { ...TABLE.cell, colSpan: 2 } } } }));
    expect(find(merged, 'cells-merge').unavailable).toBeNull();
    expect(find(merged, 'cell-split').unavailable).toBeNull();
  });

  it('a caret has nothing to cut or copy; a browser that withholds the clipboard is named', () => {
    const caret: readonly MenuSection[] = menuSections(input({ selection: { complete: true, text: '' } }));
    expect(find(caret, 'cut').unavailable).toBe(NOTHING_SELECTED);
    expect(find(caret, 'copy').unavailable).toBe(NOTHING_SELECTED);
    expect(find(caret, 'paste').unavailable).toBeNull();
    const withheld: readonly MenuSection[] = menuSections(input({ clipboard: { read: 'This browser does not let a page read the clipboard. Press Ctrl+V.', write: null } }));
    expect(find(withheld, 'paste').unavailable).toBe('This browser does not let a page read the clipboard. Press Ctrl+V.');
    expect(find(withheld, 'paste-plain').unavailable).toBe('This browser does not let a page read the clipboard. Press Ctrl+V.');
    expect(find(withheld, 'copy').unavailable).toBeNull();
  });

  it('without the right to edit, everything that changes the document says why; Copy still copies', () => {
    const reason: string = 'You can only view this document.';
    const sections: readonly MenuSection[] = menuSections(input({ editReason: reason, context: { link: 'https://example.com/', image: IMAGE, table: TABLE } }));
    const all: readonly MenuItem[] = sections.flatMap((s: MenuSection) => s.items);
    expect(all.filter((i: MenuItem) => i.unavailable !== reason).map((i: MenuItem) => i.id)).toEqual(['copy']);
  });

  it('a comment waits for its author’s name; a document without pictures says so on Replace', () => {
    const sections: readonly MenuSection[] = menuSections(input({ commentAuthor: null, pictures: 'Pictures cannot be sent in a chat.', context: { ...PLAIN, image: IMAGE } }));
    expect(find(sections, 'comment').unavailable).toBe(COMMENT_NEEDS_AUTHOR);
    expect(find(sections, 'image-replace').unavailable).toBe('Pictures cannot be sent in a chat.');
    expect(find(sections, 'image-alt').unavailable).toBeNull();
  });
});
