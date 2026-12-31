/**
 * The files on a desktop: the ones in its own folder, in the person's private storage. Where that
 * folder is, how an icon names a file in it, and what a new one is called. Names are other
 * people's text (a space's, an app's), so each becomes one plain folder name. Pure.
 */
import type { MapStep } from './desk-map';

const ROOT: string = '/Desktop';
const LONGEST: number = 80;

export type StorageHere = { readonly kind: 'ready' } | { readonly kind: 'off'; readonly why: string };
export interface FolderItem { readonly name: string; readonly kind: 'file' | 'folder'; readonly path: string }

export const fileKey = (name: string): string => `file:${name}`;

function plainName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what is taken out
  const plain: string = name.replace(/[/\\\u0000-\u001f\u007f]+/g, '-').trim().slice(0, LONGEST).trim();
  return plain === '' || plain === '.' || plain === '..' ? 'Space' : plain;
}

/** The folder of a space's desktop: named for the space and the one it is in. null until where it is is known. */
export function homeFor(path: readonly MapStep[]): string | null {
  const last: MapStep | undefined = path[path.length - 1];
  if (last === undefined) return null;
  const above: MapStep | undefined = path.length > 2 ? path[path.length - 2] : undefined;
  return `${ROOT}/${above === undefined ? '' : `${plainName(above.name)} - `}${plainName(last.name)}`;
}

/** Every folder on the way to `path`, outermost first, itself last. */
export const foldersTo = (path: string): string[] => path.split('/').slice(1).map((_: string, i: number, parts: string[]): string => `/${parts.slice(0, i + 1).join('/')}`);

/** Where a name's extension starts; its end for a name with none. */
export function stemEnd(name: string): number {
  const dot: number = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}

/** `wanted`, or with the first number that makes it free. */
export function freeName(wanted: string, taken: ReadonlySet<string>): string {
  const [stem, extension]: readonly [string, string] = [wanted.slice(0, stemEnd(wanted)), wanted.slice(stemEnd(wanted))];
  let name: string = wanted;
  for (let n: number = 2; taken.has(name); n += 1) name = `${stem} ${n}${extension}`;
  return name;
}
