/** The window something is drawn in, as it shares it with the desktop (lib/desktop/app-window). Null outside one: a tab of a page, or a card. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { AppWindow, WindowFace } from '@/lib/desktop/app-window/app-window';

const AppWindowContext: React.Context<AppWindow | null> = createContext<AppWindow | null>(null);
export const AppWindowProvider: React.Provider<AppWindow | null> = AppWindowContext.Provider;
export const useAppWindow = (): AppWindow | null => useContext(AppWindowContext);

const NEVER = (): (() => void) => (): void => undefined;
const NO_FACE = (): null => null;
export const useWindowFace = (of: AppWindow | null): WindowFace | null => useSyncExternalStore<WindowFace | null>(of?.subscribe ?? NEVER, of?.snapshot ?? NO_FACE);
