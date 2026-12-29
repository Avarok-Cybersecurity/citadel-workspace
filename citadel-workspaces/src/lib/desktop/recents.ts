/**
 * "Recent" on a desktop: the apps this person opened in this space and the files and documents
 * they opened anywhere in the workspace, as one list, newest first. The two are kept apart (apps
 * with the space's desktop, files by lib/recent-files); this only orders them. Pure.
 */
import type { RecentFile } from '@/lib/recent-files/recent-file';
import type { RecentApp } from './desk-memory';

export type DeskRecent =
  | { readonly kind: 'app'; readonly recent: RecentApp }
  | { readonly kind: 'file'; readonly file: RecentFile };

export const RECENTS_SHOWN: number = 8;

const at = (recent: DeskRecent): number => (recent.kind === 'app' ? recent.recent.at : recent.file.openedAt);

export function mergeRecents(apps: readonly RecentApp[], files: readonly RecentFile[]): DeskRecent[] {
  const all: DeskRecent[] = [
    ...apps.map((recent: RecentApp): DeskRecent => ({ kind: 'app', recent })),
    ...files.map((file: RecentFile): DeskRecent => ({ kind: 'file', file })),
  ];
  // Stable for equal times: an app before a file, each in the order it was given.
  return all.sort((a: DeskRecent, b: DeskRecent): number => at(b) - at(a)).slice(0, RECENTS_SHOWN);
}
