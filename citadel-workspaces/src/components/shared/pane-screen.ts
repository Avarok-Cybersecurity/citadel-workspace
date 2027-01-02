/** The full screen of the pane something is shown in, for a pane whose contents draw its button and answer its keys themselves (the desktop). null: nothing here can fill the screen. */
import { createContext } from 'react';
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';

export const PaneScreen: React.Context<PaneFullscreen | null> = createContext<PaneFullscreen | null>(null);
