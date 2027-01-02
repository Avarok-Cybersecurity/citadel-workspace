/** Gives the window this is drawn in its menus, for as long as it is: what the desktop's own windows (Files, Apps) do as an app does with `menus::set`. */
import { useEffect, useRef, type MutableRefObject } from 'react';
import type { AppWindow } from '@/lib/desktop/app-window/app-window';
import { barMenusOf, doneBy, type OwnMenu } from '@/lib/desktop/bar/own-menus';
import { useAppWindow } from './app-window-context';

export function useOwnMenus(menus: readonly OwnMenu[]): void {
  const own: AppWindow | null = useAppWindow();
  const now: MutableRefObject<readonly OwnMenu[]> = useRef<readonly OwnMenu[]>(menus);
  now.current = menus;
  const said: MutableRefObject<string | null> = useRef<string | null>(null);
  useEffect((): (() => void) | undefined => {
    if (own === null) return undefined;
    own.enter((menu: string, id: string): void => doneBy(now.current, menu, id)?.());
    return (): void => { said.current = null; own.leave(); };
  }, [own]);
  // What a row does is read when it is chosen; only what the bar shows is told, and only when it is something else.
  useEffect((): void => {
    const bar: ReturnType<typeof barMenusOf> = barMenusOf(menus);
    const words: string = JSON.stringify(bar);
    if (own === null || said.current === words) return;
    said.current = words;
    own.show(null, bar);
  });
}
