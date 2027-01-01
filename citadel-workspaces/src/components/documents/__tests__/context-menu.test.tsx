/**
 * The page view's context menu and table borders over the real cdoc-edit (the editor harness:
 * production host, engine and wasm, inside the real ribbon). jsdom has no layout, so a pointer
 * cannot aim at a cell here; the menu opens from the keyboard (Shift+F10, the menu key), and the
 * browser checks (scripts/check-docs-context-menu.mjs) aim the pointer.
 */
import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { EditorContext, TableAtSelection } from '@/lib/cdoc/editor/controller';
import { key, mount, settled, statedViewport, type Mounted } from './editor-harness';

statedViewport();

const CSS_PER_PT100: number = 96 / 7200;

async function tableAt(editor: Mounted['editor']): Promise<TableAtSelection> {
  const context: EditorContext = await editor.context();
  if (context.table === null) throw new Error('the caret is not in a table');
  return context.table;
}

async function inTable(): Promise<Mounted & { user: UserEvent }> {
  const mounted: Mounted = await mount('main-thread');
  await act(async () => { await mounted.editor.execute({ name: 'insertTable', rows: 2, cols: 2 }); });
  await tableAt(mounted.editor);
  return { ...mounted, user: userEvent.setup() };
}

async function openByKeyboard(input: HTMLElement, how: 'shift-f10' | 'menu-key'): Promise<HTMLElement> {
  if (how === 'shift-f10') key(input, 'F10', { shiftKey: true });
  else key(input, 'ContextMenu');
  return screen.findByTestId('docs-context-menu');
}

describe('the document’s context menu', () => {
  it('opens from Shift+F10 in a table with the table’s items, and Insert row below adds a row', async () => {
    const { editor, input, errors, user } = await inTable();
    const menu: HTMLElement = await openByKeyboard(input, 'shift-f10');
    expect(menu).toHaveAccessibleName('Document actions');
    for (const id of ['row-above', 'row-below', 'column-left', 'column-right', 'row-delete', 'column-delete', 'table-delete', 'cells-merge', 'cell-split', 'column-width', 'row-height']) {
      expect(screen.getByTestId(`docs-menu-${id}`)).toBeInTheDocument();
    }
    await user.click(screen.getByTestId('docs-menu-row-below'));
    await settled(editor);
    await waitFor(async () => expect((await tableAt(editor)).rows).toBe(3));
    expect(screen.queryByTestId('docs-context-menu')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('the menu key opens it too; an item that cannot act shows why and, chosen, says so instead of doing nothing', async () => {
    const { editor, input, clipboard, user } = await inTable();
    await openByKeyboard(input, 'menu-key');
    const cut: HTMLElement = screen.getByTestId('docs-menu-cut');
    expect(cut).toHaveAttribute('aria-disabled', 'true');
    expect(cut).toHaveAccessibleDescription('Select some text first.');
    expect(screen.getByTestId('docs-menu-cell-split')).toHaveAccessibleDescription('This cell is not merged.');
    const before: TableAtSelection = await tableAt(editor);
    await user.click(cut);
    await waitFor(() => expect(screen.getByTestId('docs-ribbon-status')).toHaveTextContent('Select some text first.'));
    expect(clipboard).toEqual([]);
    expect((await tableAt(editor)).rows).toBe(before.rows);
  });

  it('Escape in the moment the menu opens closes it, before the library has stacked it', async () => {
    const { editor, input } = await inTable();
    // In the mutation that adds the menu, as input does when it overtakes the render that follows.
    let pressed: boolean = false;
    const watch: MutationObserver = new MutationObserver((): void => {
      const menu: HTMLElement | null = document.querySelector('[data-testid="docs-context-menu"]');
      if (menu === null || pressed) return;
      pressed = true;
      (document.activeElement ?? menu).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    watch.observe(document.body, { childList: true, subtree: true });
    key(input, 'F10', { shiftKey: true });
    await waitFor(() => expect(pressed).toBe(true));
    watch.disconnect();
    await settled(editor);
    await waitFor(() => expect(screen.queryByTestId('docs-context-menu')).toBeNull());
    expect(input).toHaveFocus();
  });

  it('Escape before the menu has opened keeps it closed, and the next request opens it', async () => {
    const { editor, input } = await inTable();
    key(input, 'F10', { shiftKey: true });
    key(input, 'Escape');
    await settled(editor);
    await settled(editor);
    expect(screen.queryByTestId('docs-context-menu')).toBeNull();
    await openByKeyboard(input, 'shift-f10');
  });

  it('Column width… sets the column from a form, and refuses one under the minimum', async () => {
    const { editor, input, user } = await inTable();
    await openByKeyboard(input, 'shift-f10');
    await user.click(screen.getByTestId('docs-menu-column-width'));
    const field: HTMLElement = await screen.findByTestId('docs-menu-column-width-value');
    await user.clear(field);
    await user.type(field, '10');
    await user.click(screen.getByTestId('docs-menu-column-width-submit'));
    expect(await screen.findByTestId('docs-menu-column-width-invalid')).toHaveTextContent('The smallest size is 18 pt.');
    await user.clear(field);
    await user.type(field, '50');
    await user.click(screen.getByTestId('docs-menu-column-width-submit'));
    await settled(editor);
    await waitFor(async () => expect((await tableAt(editor)).sizes.columnWidths[0]).toBe(5000));
  });

  it('Row height… sets an exact height', async () => {
    const { editor, input, user } = await inTable();
    await openByKeyboard(input, 'shift-f10');
    await user.click(screen.getByTestId('docs-menu-row-height'));
    await user.selectOptions(await screen.findByTestId('docs-menu-row-rule'), 'exact');
    await user.type(screen.getByTestId('docs-menu-row-height-value'), '40');
    await user.click(screen.getByTestId('docs-menu-row-height-submit'));
    await settled(editor);
    await waitFor(async () => expect((await tableAt(editor)).sizes.rowHeights[0]).toEqual({ kind: 'exact', height: 4000 }));
  });
});

describe('a table’s borders', () => {
  it('dragging a column border trades width with its neighbour, as one edit', async () => {
    const { editor, errors } = await inTable();
    const widths: readonly number[] = (await tableAt(editor)).sizes.columnWidths;
    const border: HTMLElement = (await screen.findAllByTestId('table-border-column')).find((b: HTMLElement) => b.dataset.index === '0') as HTMLElement;
    expect(border.className).toContain('cursor-col-resize');
    const drag = (type: string, x: number): void => {
      act(() => { border.dispatchEvent(new MouseEvent(type, { button: 0, clientX: x, clientY: 10, bubbles: true, cancelable: true })); });
    };
    drag('pointerdown', 100);
    drag('pointermove', 100 + 1500 * CSS_PER_PT100);
    drag('pointerup', 100 + 1500 * CSS_PER_PT100);
    await settled(editor);
    await waitFor(async () => expect((await tableAt(editor)).sizes.columnWidths).toEqual([widths[0] + 1500, widths[1] - 1500]));
    expect(errors).toEqual([]);
  });
});
