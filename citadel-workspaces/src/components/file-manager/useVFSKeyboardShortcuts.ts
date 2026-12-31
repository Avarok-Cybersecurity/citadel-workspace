import { useEffect, useCallback } from "react";
import type { RevfsNode } from "@/types/revfs-types";
import { findNodeByPath } from "@/lib/revfs/tree-operations";
import { globalShortcutMayFire } from "@/lib/global-shortcut";
import { isForeignKeyTarget } from "./vfs-shortcuts";
import { answerVFSKey } from './vfs-key-actions';
import type { VFSItemActions } from './vfs-item-actions';

interface KeyboardShortcutsDeps {
  tree: RevfsNode;
  selectedPaths: ReadonlySet<string>;
  renamingPath: string | null;
  currentPath: string;
  hasPasteItems: boolean;
  actions: VFSItemActions;
  setRenamingPath: (path: string | null) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
}

/**
 * The file manager's keys, answering exactly what vfs-shortcuts.ts lists and the
 * menus advertise. Space is not here: the focused item answers it (it selects,
 * and the selection is what the inspector shows).
 */
export function useVFSKeyboardShortcuts({
  tree, selectedPaths, renamingPath, currentPath, hasPasteItems,
  actions, setRenamingPath, onSelectAll, onClearSelection,
}: KeyboardShortcutsDeps): void {
  const getSelectedNodes: () => RevfsNode[] = useCallback((): RevfsNode[] => {
    return Array.from(selectedPaths)
      .map(path => findNodeByPath(tree, path))
      .filter((n): n is RevfsNode => n !== null);
  }, [selectedPaths, tree]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent): void => {
      if (renamingPath || !globalShortcutMayFire(e) || isForeignKeyTarget(e.target)) return;
      answerVFSKey(e, { selected: getSelectedNodes(), currentPath, hasPasteItems, actions, onRename: setRenamingPath, onSelectAll, onClearSelection });
    };

    document.addEventListener('keydown', handleKeyDown);
    return (): void => document.removeEventListener('keydown', handleKeyDown);
  }, [renamingPath, getSelectedNodes, currentPath, hasPasteItems, actions, onSelectAll, onClearSelection, setRenamingPath]);
}
