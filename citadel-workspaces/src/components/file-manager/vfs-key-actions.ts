/**
 * What a key does to a selection, exactly as vfs-shortcuts.ts lists it and the menus advertise it:
 * for the file manager's page, which hears the document, and for a window's list, which hears itself.
 */
import type { RevfsNode } from "@/types/revfs-types";
import { VFS_SHORTCUTS, matchesShortcut, type VfsShortcut } from "./vfs-shortcuts";
import { canDelete, canDownload, canModify } from './item-permissions';
import type { VFSItemActions } from './vfs-item-actions';

export interface VFSKeyDeps {
  selected: readonly RevfsNode[];
  currentPath: string;
  hasPasteItems: boolean;
  actions: VFSItemActions;
  onRename: (path: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
}

/** Answers `e` if it is one of the file manager's keys and there is something for it to do. */
export function answerVFSKey(e: KeyboardEvent, { selected, currentPath, hasPasteItems, actions, onRename, onSelectAll, onClearSelection }: VFSKeyDeps): void {
  const modifiable: RevfsNode[] = selected.filter(canModify);
  const on = (s: VfsShortcut): boolean => matchesShortcut(e, s);

  if (on(VFS_SHORTCUTS.rename)) {
    if (selected.length === 1 && modifiable.length === 1) {
      e.preventDefault();
      onRename(modifiable[0].path);
    }
  } else if (on(VFS_SHORTCUTS.download)) {
    if (selected.length === 1 && canDownload(selected[0])) {
      e.preventDefault();
      actions.download(selected[0]);
    }
  } else if (on(VFS_SHORTCUTS.remove)) {
    const deletable: RevfsNode[] = selected.filter(canDelete);
    if (deletable.length > 0) { e.preventDefault(); actions.remove(deletable); }
  } else if (on(VFS_SHORTCUTS.copy)) {
    if (modifiable.length > 0) { e.preventDefault(); actions.copy(modifiable); }
  } else if (on(VFS_SHORTCUTS.cut)) {
    if (modifiable.length > 0) { e.preventDefault(); actions.cut(modifiable); }
  } else if (on(VFS_SHORTCUTS.paste)) {
    if (hasPasteItems) { e.preventDefault(); void actions.paste(currentPath); }
  } else if (on(VFS_SHORTCUTS.selectAll)) {
    e.preventDefault(); onSelectAll();
  } else if (on(VFS_SHORTCUTS.clear)) {
    if (selected.length > 0) { e.preventDefault(); onClearSelection(); }
  }
}
