import { Monitor, Cloud, Upload, Download, FileText } from "lucide-react";
import { RevfsFileState, type RevfsNode } from "@/types/revfs-types";
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';
import { FILE_FAMILY_COLOURS, fileFamily } from '@/lib/file-icons/file-families';

/** The two orders the address bar offers: by name, or by when it last changed. */
export type SortField = 'name' | 'date';
export type SortDirection = 'asc' | 'desc';

/** Folders first, then the chosen order. */
export function sortItems(items: readonly RevfsNode[], field: SortField, direction: SortDirection): RevfsNode[] {
  return [...items].sort((a: RevfsNode, b: RevfsNode): number => {
    if (a.type !== b.type) return a.type === 'directory' ? -1 : 1;
    const cmp: number = field === 'name' ? a.name.localeCompare(b.name) : a.updatedAt - b.updatedAt;
    return direction === 'asc' ? cmp : -cmp;
  });
}


/** The lucide icon component a file state is marked with. */
type FileIcon = typeof Monitor;

export interface FileStateStyle {
  icon: FileIcon;
  color: string;
  title: string;
}

export const stateConfig: Record<RevfsFileState, FileStateStyle> = {
  [RevfsFileState.Hosted]: { icon: Monitor, color: 'text-muted-foreground', title: 'Hosted (stored for peer)' },
  [RevfsFileState.Remote]: { icon: Cloud, color: 'text-primary-accent', title: 'Remote (downloadable)' },
  [RevfsFileState.Sent]: { icon: Upload, color: 'text-success-emphasis', title: 'Sent' },
  [RevfsFileState.Received]: { icon: Download, color: 'text-primary-accent', title: 'Received' },
  [RevfsFileState.ServerStored]: { icon: Cloud, color: 'text-muted-foreground', title: 'Server stored (downloadable)' },
  [RevfsFileState.LiveDocument]: { icon: FileText, color: 'text-primary-accent', title: 'Live document (opens in its chat)' },
};

/**
 * Why a file or folder name is unusable, or null. Shared by rename and New
 * folder: New folder never checked, so "a/b" was read as a path and refused as
 * "Parent directory not found: /a", about a folder nobody asked for.
 */
export function entryNameError(name: string): string | null {
  if (!name.trim()) return 'Name cannot be empty';
  if (name.includes('/') || name.includes('\\')) return 'Name cannot contain slashes';
  if (name === '.' || name === '..') return 'Invalid name';
  if (name.length > 255) return 'Name too long';
  return null;
}

/** Four letters fit the badge at its 10px size. */
const LABEL_LENGTH: number = 4;

/**
 * The coloured extension badge on every file. Its family and colour are the file-icon table's
 * (lib/file-icons/file-families), so a badge and a file's icon never disagree about a name.
 */
export interface FileBadge {
  label: string;
  /** A CSS colour from FILE_FAMILY_COLOURS: fixed in both themes, carrying white text at AA. */
  colour: string;
}

export function fileBadge(name: string): FileBadge {
  const ext: string = extensionOf(name);
  if (ext === '') return { label: 'FILE', colour: FILE_FAMILY_COLOURS.other };
  return { label: ext.slice(0, LABEL_LENGTH).toUpperCase(), colour: FILE_FAMILY_COLOURS[fileFamily(name)] };
}
