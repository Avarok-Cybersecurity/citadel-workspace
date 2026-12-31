/**
 * What can be done with a file in the explorer of a desktop, beyond any file manager's: open it in an
 * app's window on this desktop, on the file itself, and stand it there as a card. Only for the
 * person's own storage: an app is let save nothing in a folder someone shares with them.
 */
import { useMemo } from 'react';
import { toast } from 'sonner';
import { activateFile, openersOfNode } from '@/components/file-manager/file-openers';
import type { UseFileManagerContentResult } from '@/components/file-manager/useFileManagerContent';
import type { VFSItemActions } from '@/components/file-manager/vfs-item-actions';
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';
import { useFileOpeners, type FileOpeners } from '@/lib/citadel-apps/openers/file-openers-context';
import type { FileOpener, Openers } from '@/lib/citadel-apps/openers/openers';
import { isLiveDocument } from '@/lib/revfs/file-states';
import type { RevfsNode } from '@/types/revfs-types';
import type { FilesDesk } from '../desk-ports';

/** The picture of the entry at `path`, where a card grows from: in the window in sight, not one on another desktop. */
const pictureOf = (path: string): DOMRect | null => [...document.querySelectorAll(`.fx [data-key="${CSS.escape(path)}"] .fx-plate`)].find((el: Element): boolean => el.closest('[inert]') === null)?.getBoundingClientRect() ?? null;

export function useDeskActions(base: VFSItemActions, desk: FilesDesk, { storage }: Pick<UseFileManagerContentResult, 'storage'>): VFSItemActions {
  const { available, lastChoices }: FileOpeners = useFileOpeners();
  const mine: boolean = storage.kind === 'server';
  return useMemo((): VFSItemActions => {
    if (!mine) return base;
    const here: ReadonlySet<string> = new Set(desk.openers.map((o: FileOpener): string => o.id));
    const all: readonly FileOpener[] = [...available.filter((o: FileOpener): boolean => !here.has(o.id)), ...desk.openers];
    const openersOf = (node: RevfsNode): Openers | null => openersOfNode(node, all, lastChoices.of(extensionOf(node.name)) ?? desk.makerOf(node.name));
    const openIn = (app: FileOpener, node: RevfsNode): void => {
      if (!here.has(app.id)) { base.openIn(app, node); return; }
      lastChoices.choose(extensionOf(node.name), app.id);
      desk.open(node.path, app.id);
    };
    return {
      ...base, openersOf, openIn,
      openFile: (node: RevfsNode): void => {
        if (isLiveDocument(node)) { base.openFile(node); return; }
        activateFile(node, { openersOf, openIn, download: base.download }, (notice: string): void => { toast.info(notice); });
      },
      asWidget: (node: RevfsNode): (() => void) | null => {
        const stand: ((from: DOMRect | null) => void) | null = node.type === 'file' ? desk.cardFor(node.path) : null;
        return stand === null ? null : (): void => stand(pictureOf(node.path));
      },
    };
  }, [base, desk, mine, available, lastChoices]);
}
