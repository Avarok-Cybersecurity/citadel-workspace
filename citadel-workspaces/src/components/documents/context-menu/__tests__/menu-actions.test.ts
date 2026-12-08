/**
 * What choosing a menu item does, against the ribbon's real runner over the FakeEditor (the
 * ribbon suite's one double; the real engine is driven by context-menu.test.tsx): an item that
 * cannot act says why and sends nothing, and Paste as plain text drops the cursor's formatting.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CLEAR_FORMATTING } from '@/lib/cdoc/editor/caret-formatting';
import type { EditorContext, EditorPosition, SelectionText } from '@/lib/cdoc/editor/controller';
import { useRibbonValue, type Ribbon } from '../../ribbon/ribbon-context';
import { FakeEditor, editorState, knownCaret } from '../../ribbon/__tests__/fake-editor';
import { MAY_EDIT, TestClipboard, fixedEnvironment } from '../../ribbon/__tests__/render-ribbon';
import { chooseMenuItem, type MenuSurface } from '../menu-actions';
import { menuSections, NOT_CROPPED, type MenuItem } from '../menu-items';

const P: EditorPosition = new Uint8Array([9]) as EditorPosition;
const Q: EditorPosition = new Uint8Array([10]) as EditorPosition;
const IMAGE_HERE: EditorContext = { link: null, image: { from: P, to: Q, contentId: 'c', alt: null, width: 1, height: 1, crop: null, selected: false }, table: null };

interface Rig { editor: FakeEditor; clipboard: TestClipboard; ribbon: () => Ribbon; opened: string[]; picked: number; cropped: number }

function rig(selectionText: SelectionText): Rig {
  const editor: FakeEditor = new FakeEditor(knownCaret({}, {}));
  editor.state = editorState(knownCaret({}, {}), { selectionText });
  const clipboard: TestClipboard = new TestClipboard();
  const { result } = renderHook(() => useRibbonValue(editor, editor.state, MAY_EDIT, fixedEnvironment(clipboard), false));
  return { editor, clipboard, ribbon: (): Ribbon => result.current, opened: [], picked: 0, cropped: 0 };
}

function choose(r: Rig, context: EditorContext, id: string): void {
  const ribbon: Ribbon = r.ribbon();
  const item: MenuItem | undefined = menuSections({
    context, selection: r.editor.state.selectionText, editReason: null, readReason: null,
    clipboard: ribbon.environment.clipboard, commentAuthor: 'Ada', pictures: null,
  }).flatMap((s) => s.items).find((i: MenuItem) => i.id === id);
  if (item === undefined) throw new Error(`no item ${id}`);
  const surface: MenuSurface = { openDialog: (d) => r.opened.push(d), pickPicture: () => { r.picked += 1; }, cropPicture: () => { r.cropped += 1; } };
  chooseMenuItem(item, context, ribbon, surface);
}

describe('choosing a context-menu item', () => {
  it('Paste as plain text replaces the selection with the clipboard’s text in the paragraph’s own formatting, as one step', async () => {
    const r: Rig = rig({ complete: true, text: 'old' });
    r.clipboard.text = 'new\r\nlines';
    choose(r, IMAGE_HERE, 'paste-plain');
    await waitFor((): void => expect(r.editor.sent).toEqual([
      { name: 'breakUndoGroup' },
      { name: 'deleteBackward', unit: 'char' },
      { name: 'setRunProperty', patch: CLEAR_FORMATTING },
      { name: 'insertText', text: 'new\nlines' },
      { name: 'breakUndoGroup' },
    ]));
  });

  it('Paste keeps the formatting at the cursor', async () => {
    const r: Rig = rig({ complete: true, text: '' });
    r.clipboard.text = 'x';
    choose(r, IMAGE_HERE, 'paste');
    await waitFor((): void => expect(r.editor.sent).toEqual([{ name: 'breakUndoGroup' }, { name: 'insertText', text: 'x' }, { name: 'breakUndoGroup' }]));
  });

  it('an item that cannot act says why in the status line and sends nothing', async () => {
    const r: Rig = rig({ complete: true, text: '' });
    choose(r, IMAGE_HERE, 'cut');
    await waitFor((): void => expect(r.ribbon().notice).toBe('Select some text first.'));
    expect(r.editor.sent).toEqual([]);
    expect(r.clipboard.writes).toEqual([]);
  });

  it('Delete image selects the picture, then deletes it; Replace asks for a file; Alt text opens its form', async () => {
    const r: Rig = rig({ complete: true, text: '' });
    choose(r, IMAGE_HERE, 'image-delete');
    await waitFor((): void => expect(r.editor.sent).toEqual([
      { name: 'setSelection', anchor: P, head: Q },
      { name: 'deleteBackward', unit: 'char' },
    ]));
    choose(r, IMAGE_HERE, 'image-replace');
    choose(r, IMAGE_HERE, 'image-alt');
    expect(r.picked).toBe(1);
    expect(r.opened).toEqual(['imageAlt']);
  });

  it('Crop selects the picture and shows its crop handles; Reset crop selects it and clears its crop, and says so when there is none', async () => {
    const r: Rig = rig({ complete: true, text: '' });
    choose(r, IMAGE_HERE, 'image-crop');
    await waitFor((): void => expect(r.cropped).toBe(1));
    expect(r.editor.sent).toEqual([{ name: 'setSelection', anchor: P, head: Q }]);
    choose(r, IMAGE_HERE, 'image-reset-crop');
    await waitFor((): void => expect(r.ribbon().notice).toBe(NOT_CROPPED));
    expect(r.editor.sent).toHaveLength(1);
    const cropped: EditorContext = { ...IMAGE_HERE, image: { ...IMAGE_HERE.image!, crop: { left: 10, top: 0, right: 0, bottom: 0 } } };
    choose(r, cropped, 'image-reset-crop');
    await waitFor((): void => expect(r.editor.sent.slice(1)).toEqual([
      { name: 'setSelection', anchor: P, head: Q },
      { name: 'setImageCrop', crop: null },
    ]));
  });
});
