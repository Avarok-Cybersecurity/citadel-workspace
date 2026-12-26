/**
 * What a list row and a grid tile are both given: the item, how it stands, and
 * what can be done to it.
 */
import type { RevfsNode } from '@/types/revfs-types';
import type { SelectMode } from '@/hooks/useVFSSelection';
import type { VFSItemActions } from './vfs-item-actions';
import { isLiveDocument } from '@/lib/revfs/file-states';
import { formatSize } from './item-format';

export interface VFSItemViewProps {
  node: RevfsNode;
  actions: VFSItemActions;
  /** The open folder, for the menus. */
  folder: string;
  isRenaming: boolean;
  isCut: boolean;
  /** The peer whose confirmation this item awaits, or null. */
  pendingPeer: string | null;
  isSelected: boolean;
  /** Peer storage: every item is end-to-end encrypted and says so. */
  isP2P: boolean;
  /** Who put it there, by name; null where nobody is recorded (folders). */
  from: string | null;
  modified: string;
  hasPasteItems: boolean;
  onSelect: (path: string, mode: SelectMode) => void;
  onStartRename: (node: RevfsNode) => void;
  onRenameCancel: () => void;
}

/** "3 items", "Empty": a folder's size, as the tiles and inspector show it. */
export function folderSummary(node: RevfsNode): string {
  const n: number = node.children?.length ?? 0;
  if (n === 0) return 'Empty';
  return `${n} item${n === 1 ? '' : 's'}`;
}

/** A live document's size cell: short enough for the list's 72px Size column on a phone. */
export const LIVE_DOCUMENT_SIZE: string = 'Live doc';

/**
 * A folder's count, a file's byte length, or "Live doc". A live document's entry in /Documents is
 * a pointer to a document kept live in its chat (lib/revfs/live-documents.ts): it records no byte length,
 * and its metadata's fileSize of 0 drew as "0 B" for a document with contents.
 */
export function itemSize(node: RevfsNode): string {
  if (node.type === 'directory') return folderSummary(node);
  if (isLiveDocument(node)) return LIVE_DOCUMENT_SIZE;
  return formatSize(node.fileMetadata?.fileSize ?? 0);
}

export function openTitle(node: RevfsNode, opens: boolean): string | undefined {
  return opens ? `${node.name} (double-click or Enter to open)` : undefined;
}

/**
 * Name takes the room; Size keeps its width; From and Modified show where the LIST is wide enough. Its own width
 * decides, not the window's: the sidebar can take 264px of a tablet, which left the name none at all.
 */
export const LIST_COLUMNS: string = 'grid grid-cols-[minmax(0,1fr)_72px_16px] [@container(min-width:640px)]:grid-cols-[minmax(0,1fr)_minmax(0,160px)_80px_120px_16px] items-center gap-x-[12px]';
/** The two columns that need that room, and the box whose width is measured. */
export const LIST_WIDE_ONLY: string = 'hidden [@container(min-width:640px)]:block';
export const LIST_BOX: string = '[container-type:inline-size]';
