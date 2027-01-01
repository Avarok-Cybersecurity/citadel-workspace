/**
 * The style of an account's desktops: which look or installed theme it chose (kept per account on
 * this device, with its desktops; null means it has never chosen) and that look, loaded. A theme
 * is its base look with the theme's own numbers and glyphs (theme-format.ts). Only the look in use is
 * fetched. While another is on its way the one in use stays, so choosing never blanks the desk.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { KeptStyle } from '@/lib/desktop/desk-memory';
import type { StylePort } from '@/lib/desktop/desk-store';
import { FIRST_STYLE, resolveStyle, type KeptLooks, type ResolvedStyle } from '@/lib/desktop/looks/kept-looks';
import type { LookId } from '@/lib/desktop/looks/look-spec';
import { themedSpec, type ThemePackage } from '@/lib/desktop/looks/theme-format';
import { errorLog } from '@/lib/debug-config';
import { loadLook } from './looks';
import type { DeskLook } from './looks/desk-look';

export interface DeskStyle {
  /** null until the first look has arrived. */
  readonly look: DeskLook | null;
  readonly chosen: KeptStyle;
  /** The themes this account installed, for the place it chooses. */
  readonly themes: readonly ThemePackage[];
  readonly choose: (style: KeptStyle) => void;
}


export function useDeskStyle(port: StylePort | null, load: (id: LookId) => Promise<DeskLook> = loadLook): DeskStyle {
  const [held, setHeld] = useState<{ readonly chosen: KeptStyle; readonly themes: readonly ThemePackage[]; readonly read: boolean }>({ chosen: FIRST_STYLE, themes: [], read: port === null });
  const [loaded, setLoaded] = useState<DeskLook | null>(null);
  const portRef: MutableRefObject<StylePort | null> = useRef<StylePort | null>(port);
  portRef.current = port;
  const portKey: string | null = port?.key ?? null;
  // A choice made before the kept one arrives wins over it.
  const decided: MutableRefObject<boolean> = useRef<boolean>(false);

  useEffect((): (() => void) | undefined => {
    const from: StylePort | null = portRef.current;
    if (portKey === null || from === null) return undefined;
    let live: boolean = true;
    from.load().then((kept: KeptLooks): void => { if (live) setHeld((h): typeof h => ({ chosen: decided.current ? h.chosen : kept.style ?? FIRST_STYLE, themes: kept.themes, read: true })); })
      .catch((error: unknown): void => { errorLog('Desktop', 'the desktop style kept on this device could not be read', error); if (live) setHeld((h): typeof h => ({ ...h, read: true })); });
    return (): void => { live = false; };
  }, [portKey]);

  const { read, chosen, themes } = held;
  const resolved: ResolvedStyle = useMemo((): ResolvedStyle => resolveStyle(chosen, themes), [chosen, themes]);
  const id: LookId = resolved.look;
  useEffect((): (() => void) | undefined => {
    if (!read) return undefined;
    let live: boolean = true;
    load(id).then((arrived: DeskLook): void => { if (live) setLoaded(arrived); })
      .catch((error: unknown): void => errorLog('Desktop', `the ${id} look could not be loaded`, error));
    return (): void => { live = false; };
  }, [id, read, load]);

  const choose: (style: KeptStyle) => void = useCallback((style: KeptStyle): void => {
    decided.current = true;
    setHeld((h): typeof h => ({ ...h, chosen: style, read: true }));
    portRef.current?.save(style).catch((error: unknown): void => errorLog('Desktop', 'the desktop style was not kept on this device', error));
  }, []);
  // The look that has arrived, in the theme's numbers once it is the theme's own base: a theme chosen while its
  // base is on its way waits for it, so no look is ever drawn with another's numbers.
  const theme: ThemePackage | null = resolved.theme;
  const look: DeskLook | null = useMemo((): DeskLook | null => {
    if (loaded === null || theme === null || theme.base !== loaded.spec.id) return loaded;
    return { ...loaded, spec: themedSpec(loaded.spec, theme) };
  }, [loaded, theme]);
  return { look, chosen, themes, choose };
}
