/**
 * Full screen for a pane, the same for every pane that has it (an app's tab, the desktop): one
 * button, which says which state it is in and changes it, and the bar the pane wears while it
 * fills the screen, where that button then stands (hooks/use-pane-fullscreen.ts). The desktop
 * wears no such bar: its own has the button (components/desktop/looks/shell/bar).
 *
 * The filled pane is laid over the app's own chrome and under everything the app draws above a
 * page: loaders, banners, menus, dialogs, toasts and an incoming call all stay in sight and in
 * reach (tailwind.config.ts gives those z-loader and up).
 */
import { Maximize } from 'lucide-react';
import { Minimize } from '@/components/desktop/desktop-icons';
import type { PaneFullscreen } from '@/hooks/use-pane-fullscreen';

/** The pane while it fills the page: over the app's chrome, under its overlays. */
export const FILLED_PANE: string = 'fixed inset-0 z-[90] mt-0 flex min-h-0 min-w-0 flex-col bg-background';

interface FullscreenButtonProps {
  screen: PaneFullscreen;
  /** What fills the screen, for the button's name: "Kanban", "the desktop". */
  what: string;
}

export function FullscreenButton({ screen, what }: FullscreenButtonProps): JSX.Element {
  const label: string = screen.on ? 'Leave full screen' : `Show ${what} full screen`;
  const Icon: typeof Maximize = screen.on ? Minimize : Maximize;
  return (
    <button
      ref={screen.button}
      type="button"
      aria-pressed={screen.on}
      aria-label={label}
      title={screen.on ? 'Leave full screen (Esc)' : 'Full screen'}
      aria-keyshortcuts={screen.on ? 'Escape' : undefined}
      onClick={screen.on ? screen.leave : screen.enter}
      data-testid="pane-fullscreen"
      className="flex h-[44px] w-[44px] flex-shrink-0 items-center justify-center self-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon aria-hidden className="h-[18px] w-[18px]" />
    </button>
  );
}

/** The bar over a pane that fills the screen: what it is, and the way back. */
export function FilledPaneBar({ screen, what }: FullscreenButtonProps): JSX.Element {
  return (
    <div className="flex h-[44px] flex-none items-center justify-between gap-[8px] border-b border-border bg-card pl-[14px] pr-[2px]" data-testid="pane-fullscreen-bar">
      <span className="min-w-0 truncate text-sm font-medium first-letter:uppercase">{what}</span>
      <FullscreenButton screen={screen} what={what} />
    </div>
  );
}
