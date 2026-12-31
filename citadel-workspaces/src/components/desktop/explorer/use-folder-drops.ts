/**
 * Moving by dragging, and dropping files from the computer. What is held is known here and not to
 * the browser's own drag data, so nothing of a file's name or place leaves the window. A folder
 * takes what "Move to…" would offer it (move-destinations.ts), and shows that it does.
 */
import { useCallback, useMemo, useRef, useState, type DragEvent, type MutableRefObject } from 'react';
import { moveDestinations, type MoveDestination } from '@/components/file-manager/move-destinations';
import type { RevfsNode } from '@/types/revfs-types';

export interface FolderDrops {
  /** The folder that would take what is held over it. */
  readonly takes: string | null;
  readonly lift: (e: DragEvent, nodes: RevfsNode[]) => void;
  readonly over: (e: DragEvent, folder: string | null) => void;
  readonly drop: (e: DragEvent, folder: string | null) => void;
  readonly end: () => void;
}

/** Firefox drags nothing without data; this says only that something is held. */
const MARK: string = 'application/x-citadel-held';

interface Held { readonly nodes: RevfsNode[]; readonly to: ReadonlySet<string> }

export function useFolderDrops(tree: RevfsNode | null, onMove: (nodes: RevfsNode[], folder: string) => void, onFiles: (folder: string, files: FileList) => void): FolderDrops {
  const held: MutableRefObject<Held | null> = useRef<Held | null>(null);
  const [takes, setTakes] = useState<string | null>(null);
  const lift: FolderDrops['lift'] = useCallback((e: DragEvent, nodes: RevfsNode[]): void => {
    if (tree === null || nodes.length === 0) { e.preventDefault(); return; }
    held.current = { nodes, to: new Set(moveDestinations(tree, nodes).map((d: MoveDestination): string => d.path)) };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData(MARK, '');
  }, [tree]);
  const wouldTake: (e: DragEvent, folder: string | null) => boolean = useCallback((e: DragEvent, folder: string | null): boolean => (
    folder !== null && tree !== null && (held.current === null ? e.dataTransfer.types.includes('Files') : held.current.to.has(folder))
  ), [tree]);
  const over: FolderDrops['over'] = useCallback((e: DragEvent, folder: string | null): void => {
    const will: boolean = wouldTake(e, folder);
    if (will) { e.preventDefault(); e.dataTransfer.dropEffect = held.current === null ? 'copy' : 'move'; }
    setTakes(will ? folder : null);
  }, [wouldTake]);
  const end: () => void = useCallback((): void => { held.current = null; setTakes(null); }, []);
  const drop: FolderDrops['drop'] = useCallback((e: DragEvent, folder: string | null): void => {
    if (folder !== null && wouldTake(e, folder)) {
      e.preventDefault();
      if (held.current === null) onFiles(folder, e.dataTransfer.files); else onMove(held.current.nodes, folder);
    }
    end();
  }, [wouldTake, onMove, onFiles, end]);
  return useMemo((): FolderDrops => ({ takes, lift, over, drop, end }), [takes, lift, over, drop, end]);
}
