/**
 * The mark an app is known by where it has no picture of its own: its initials on one of a few
 * tints. Both come from the app alone (its id picks the tint, its name the letters), so an app
 * has the same mark in the launcher, on the desktop, in the window list, in a title bar and in the
 * menu, on every device, and two apps side by side can be told apart. Pure.
 */
export const MARK_TINTS: number = 6;

export interface AppMark {
  /** One or two capitals. */
  readonly initials: string;
  /** Which tint, 0 to MARK_TINTS - 1 (desktop.css mixes each from the workspace's tokens). */
  readonly tint: number;
}

/** FNV-1a over the id's UTF-16 units: small, stable, and spread enough for six tints. */
function hashOf(text: string): number {
  let hash: number = 0x811c9dc5;
  for (let i: number = 0; i < text.length; i += 1) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
  return hash;
}

const firstLetter = (word: string): string => (Array.from(word).find((ch: string): boolean => /\p{L}|\p{N}/u.test(ch)) ?? '').toUpperCase();

export function appMark(appId: string, name: string): AppMark {
  const words: string[] = name.split(/[\s._\-/]+/u).filter((word: string): boolean => firstLetter(word) !== '');
  const initials: string = words.slice(0, 2).map(firstLetter).join('');
  return { initials: initials === '' ? '?' : initials, tint: hashOf(appId) % MARK_TINTS };
}

/** The longest run of letters a tile's label shows whole. */
export const LABEL_RUN: number = 13;

/**
 * A name as a tile shows it: the pieces it may break between (after a dot, a hyphen, an
 * underscore or a slash; spaces break by themselves), with a piece too long for the tile cut to
 * an ellipsis. It never breaks inside a word; the whole name is the tile's title and its
 * accessible name.
 */
export function labelPieces(name: string): string[] {
  const pieces: string[] = name.split(/(?<=[._\-/])/u).filter((piece: string): boolean => piece !== '');
  return pieces.map((piece: string): string => piece.split(' ').map((word: string): string => (Array.from(word).length > LABEL_RUN ? `${Array.from(word).slice(0, LABEL_RUN - 1).join('')}…` : word)).join(' '));
}
