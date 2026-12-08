/**
 * What choosing a context-menu item does. An item that cannot act says why in the ribbon's
 * status line (the menu showed it already, but a choice must never pass in silence); the rest go
 * through the ribbon's runner, so a refusal is shown and focus returns to the document.
 */
import type { EditorContext, ImageAtSelection } from '@/lib/cdoc/editor/controller';
import { copySelection, cutSelection, pasteClipboard } from '../ribbon/clipboard';
import type { RibbonEditor } from '../ribbon/editor-context';
import type { Ribbon } from '../ribbon/ribbon-context';
import type { MenuDialog, MenuItem } from './menu-items';

export interface MenuSurface {
  readonly openDialog: (dialog: MenuDialog) => void;
  /** Asks for a picture file to replace `image` with. */
  readonly pickPicture: (image: ImageAtSelection) => void;
  /** Shows the selected picture's crop handles. */
  readonly cropPicture: () => void;
}

const NO_IMAGE: string = 'There is no picture here any more.';

export async function selectImage(editor: RibbonEditor, image: ImageAtSelection): Promise<void> {
  await editor.execute({ name: 'setSelection', anchor: image.from, head: image.to });
}

export function chooseMenuItem(item: MenuItem, context: EditorContext, ribbon: Ribbon, surface: MenuSurface): void {
  if (item.unavailable !== null) {
    ribbon.explain(item.unavailable);
    return;
  }
  const { attempt, environment }: Ribbon = ribbon;
  const act: MenuItem['act'] = item.act;
  switch (act.kind) {
    case 'command':
      void ribbon.run(act.command, act.what);
      return;
    case 'dialog':
      surface.openDialog(act.dialog);
      return;
    case 'clipboard':
      if (act.operation === 'copy') void attempt('copy the selection', (e: RibbonEditor): Promise<void> => copySelection(e, environment), { done: 'Copied.', reads: true });
      else if (act.operation === 'cut') void attempt('cut the selection', (e: RibbonEditor): Promise<unknown> => cutSelection(e, environment));
      else void attempt('paste', (e: RibbonEditor): Promise<void> => pasteClipboard(e, environment, act.operation === 'pastePlain'));
      return;
    case 'image': {
      const image: ImageAtSelection | null = context.image;
      if (image === null) {
        ribbon.explain(NO_IMAGE);
        return;
      }
      if (act.operation === 'replace') {
        surface.pickPicture(image);
        return;
      }
      if (act.operation === 'crop') {
        void attempt('crop the picture', async (e: RibbonEditor): Promise<void> => {
          await selectImage(e, image);
          surface.cropPicture();
        });
        return;
      }
      if (act.operation === 'resetCrop') {
        void attempt('reset the crop', async (e: RibbonEditor): Promise<void> => {
          await selectImage(e, image);
          await e.execute({ name: 'setImageCrop', crop: null });
        });
        return;
      }
      void attempt('delete the picture', async (e: RibbonEditor): Promise<void> => {
        await selectImage(e, image);
        await e.execute({ name: 'deleteBackward', unit: 'char' });
      });
      return;
    }
  }
}
