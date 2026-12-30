/**
 * What an account keeps about its desktop's style: the one it chose, and the themes it
 * installed for itself. A chosen style names a built-in look or an installed theme; these are
 * the rules for which look that draws, and for installing and removing. Pure.
 */
import type { KeptStyle } from '../desk-memory';
import { FIRST_LOOK, LOOK_IDS, type LookId } from './look-spec';
import { BUILT_IN_PREFIX, type ThemePackage } from './theme-format';

export const MAX_THEMES: number = 12;
export interface KeptLooks { readonly style: KeptStyle | null; readonly themes: readonly ThemePackage[] }
export const NO_LOOKS: KeptLooks = { style: null, themes: [] };
/** What a person who never chose is shown. */
export const FIRST_STYLE: KeptStyle = { id: FIRST_LOOK, plain: false };

export interface ResolvedStyle { readonly look: LookId; readonly theme: ThemePackage | null }
const isLook = (id: string): id is LookId => (LOOK_IDS as readonly string[]).includes(id);

/** The look a style draws. A name this client does not have (a theme removed, a look from a newer client) is the first look. */
export function resolveStyle(style: KeptStyle, themes: readonly ThemePackage[]): ResolvedStyle {
  if (isLook(style.id)) return { look: style.id, theme: null };
  const theme: ThemePackage | undefined = themes.find((t: ThemePackage): boolean => t.id === style.id);
  return theme === undefined ? { look: FIRST_LOOK, theme: null } : { look: theme.base, theme };
}

/** Whether a theme may be installed: the built-in looks' names are the client's own. */
export const installable = (theme: ThemePackage): boolean => !theme.id.startsWith(BUILT_IN_PREFIX);

/** `theme` installed: a newer copy replaces the one with its id, and past MAX_THEMES the oldest goes, never the one in use. */
export function withTheme(looks: KeptLooks, theme: ThemePackage): KeptLooks {
  if (!installable(theme)) throw new Error(`${theme.id} is a built-in look, not a theme to install`);
  const others: ThemePackage[] = looks.themes.filter((t: ThemePackage): boolean => t.id !== theme.id);
  while (others.length >= MAX_THEMES) {
    const oldest: number = others.findIndex((t: ThemePackage): boolean => t.id !== looks.style?.id);
    others.splice(oldest < 0 ? 0 : oldest, 1);
  }
  return { ...looks, themes: [...others, theme] };
}

/** A theme removed; a desktop that was using it goes back to the look it stood on. */
export function withoutTheme(looks: KeptLooks, id: string): KeptLooks {
  const gone: ThemePackage | undefined = looks.themes.find((t: ThemePackage): boolean => t.id === id);
  if (gone === undefined) return looks;
  const style: KeptStyle | null = looks.style !== null && looks.style.id === id ? { id: gone.base, plain: looks.style.plain } : looks.style;
  return { style, themes: looks.themes.filter((t: ThemePackage): boolean => t.id !== id) };
}
