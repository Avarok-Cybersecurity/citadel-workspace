/** Which icons are chosen, and the one the keyboard is at: how a press, a key and a menu change it. The person's alone, and gone with the page. Pure. */
import { nextIcon, type Layout } from './icon-grid';
import type { Cell } from './window-types';

export interface Chosen { readonly keys: readonly string[]; readonly at: string | null }
export const NONE_CHOSEN: Chosen = { keys: [], at: null };

/** `key` alone; with `more`, `key` as well as the others, or no longer. */
export function pressed(chosen: Chosen, key: string, more: boolean): Chosen {
  if (!more) return { keys: [key], at: key };
  return { keys: chosen.keys.includes(key) ? chosen.keys.filter((k: string): boolean => k !== key) : [...chosen.keys, key], at: key };
}

/** A menu asked for on `key`, or `key` taken hold of: what is chosen stays, when `key` is part of it. */
export const aimedAt = (chosen: Chosen, key: string): Chosen => (chosen.keys.includes(key) ? { ...chosen, at: key } : { keys: [key], at: key });

export function stepped(chosen: Chosen, layout: Layout, way: Cell, more: boolean): Chosen {
  const at: string | null = nextIcon(layout, chosen.at, way);
  if (at === null) return NONE_CHOSEN;
  return more ? { keys: chosen.keys.includes(at) ? chosen.keys : [...chosen.keys, at], at } : { keys: [at], at };
}

/** Without the icons that have gone; the same choice when none has. */
export function livingOf(chosen: Chosen, there: readonly string[]): Chosen {
  const keys: string[] = chosen.keys.filter((k: string): boolean => there.includes(k));
  const at: string | null = chosen.at !== null && there.includes(chosen.at) ? chosen.at : keys[keys.length - 1] ?? null;
  return keys.length === chosen.keys.length && at === chosen.at ? chosen : { keys, at };
}
