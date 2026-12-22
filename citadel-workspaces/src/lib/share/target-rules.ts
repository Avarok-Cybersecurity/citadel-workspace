/**
 * What a secure link may open: the shareable destinations (app-destinations.json), which the
 * server's kernel/secure_links/target.rs reads too. Checked before a link is made and again before
 * a resolved one is navigated to, so an open redirect is impossible even if the server ever
 * answered with something else. No React, so the landing page can carry it.
 */
import { isDestination, MAX_DESTINATION_BYTES, pathOf } from '@/lib/destinations/destinations';

export type ShareKind = 'file' | 'folder' | 'node' | 'peer-chat' | 'group-chat' | 'directory';

export const DIRECTORY_PATH: '/directory' = '/directory';
export const GROUPS_PATH: '/groups/' = '/groups/';

/** The longest target the server accepts, in bytes. */
export const MAX_TARGET_BYTES: number = MAX_DESTINATION_BYTES;

function isGroupRoute(path: string): boolean {
  return path.startsWith(GROUPS_PATH) && isDestination(path, 'shareable');
}

/**
 * Whether `target` is a path a secure link may send this app to: a shareable destination
 * (destinations.ts). Anything else -- `javascript:`, `//host`, another origin -- is refused.
 */
export function validateShareTarget(target: string): boolean {
  return isDestination(target, 'shareable');
}

/** What kind of thing a stored link opens, for the Security list. */
export function kindOfTarget(target: string): ShareKind | null {
  if (!validateShareTarget(target)) return null;
  const path: string = pathOf(target);
  if (path === DIRECTORY_PATH) return 'directory';
  if (isGroupRoute(path)) return 'group-chat';
  if (path !== '/workspace') return null;
  const params: URLSearchParams = new URLSearchParams(target.slice(path.length));
  if (params.get('showP2P') === 'true') return 'peer-chat';
  if (params.has('section')) return params.has('item') ? 'file' : 'folder';
  return params.has('nodeId') ? 'node' : null;
}

export const SHARE_KIND_NAMES: Record<ShareKind, string> = {
  file: 'File', folder: 'Folder', node: 'Page', 'peer-chat': 'Chat', 'group-chat': 'Group chat', directory: 'Directory',
};
