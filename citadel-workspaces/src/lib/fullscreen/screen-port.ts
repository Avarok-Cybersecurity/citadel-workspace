/**
 * The screen, as a pane that wants to fill it sees it: whether the browser can give the page the
 * whole screen, whether it has, and the asking. The page is what is made full screen, never the
 * pane's own element: a browser shows nothing outside a full-screen element, and the app's
 * dialogs, menus, toasts and incoming calls are drawn beside the pane, not in it.
 *
 * Asking needs the person's own press (the browser refuses otherwise), and the browser's notice
 * of how to leave is its own; nothing here touches either.
 */
import { debugLog } from '@/lib/debug-config';

export interface ScreenPort {
  /** Whether this browser can give the page the whole screen. An iPhone cannot. */
  readonly canFill: () => boolean;
  /** Whether the page has the whole screen now. */
  readonly isFilled: () => boolean;
  readonly fill: () => Promise<void>;
  readonly unfill: () => Promise<void>;
  /** Told whenever the page gets or loses the whole screen, also when the browser took it back (Escape). */
  readonly onChange: (listener: () => void) => () => void;
  /**
   * Asks the browser to hand Escape to the page while it holds the screen, where it can (Chrome
   * and Edge; holding the key down still leaves). Elsewhere one press of Escape leaves.
   */
  readonly holdEscape: () => void;
  readonly freeEscape: () => void;
  /** Whether a press of Escape comes to the page and leaves the screen as it is: false where the browser leaves full screen on it. */
  readonly escapeIsOurs: () => boolean;
  /** Told when Escape is pressed and nothing on the page took it (an open menu or dialog does). */
  readonly onEscape: (listener: () => void) => () => void;
}

/** The names Safari had for these before it took the standard ones. */
interface PrefixedDocument {
  readonly webkitFullscreenElement?: Element | null;
  readonly webkitFullscreenEnabled?: boolean;
  readonly webkitExitFullscreen?: () => Promise<void> | void;
}
interface PrefixedElement { readonly webkitRequestFullscreen?: () => Promise<void> | void }

/** The Keyboard Lock API, where the browser has it. */
interface KeyboardHold { readonly lock?: (keys: readonly string[]) => Promise<void>; readonly unlock?: () => void }

export function browserScreen(doc: Document): ScreenPort {
  const keys: KeyboardHold | undefined = (doc.defaultView?.navigator as { readonly keyboard?: KeyboardHold } | undefined)?.keyboard;
  const prefixed: PrefixedDocument = doc as unknown as PrefixedDocument;
  const root: HTMLElement & PrefixedElement = doc.documentElement as HTMLElement & PrefixedElement;
  const standard: boolean = typeof root.requestFullscreen === 'function';
  let held: boolean = typeof keys?.lock === 'function';
  const filledBy = (): Element | null => doc.fullscreenElement ?? prefixed.webkitFullscreenElement ?? null;
  return {
    canFill: (): boolean => (standard ? doc.fullscreenEnabled : typeof root.webkitRequestFullscreen === 'function' && prefixed.webkitFullscreenEnabled === true),
    isFilled: (): boolean => filledBy() !== null,
    fill: async (): Promise<void> => { await (standard ? root.requestFullscreen() : root.webkitRequestFullscreen?.()); },
    unfill: async (): Promise<void> => {
      if (filledBy() === null) return;
      await (typeof doc.exitFullscreen === 'function' ? doc.exitFullscreen() : prefixed.webkitExitFullscreen?.());
    },
    onChange: (listener: () => void): (() => void) => {
      doc.addEventListener('fullscreenchange', listener);
      doc.addEventListener('webkitfullscreenchange', listener);
      return (): void => { doc.removeEventListener('fullscreenchange', listener); doc.removeEventListener('webkitfullscreenchange', listener); };
    },
    holdEscape: (): void => { keys?.lock?.(['Escape']).catch((error: unknown): void => { held = false; debugLog('Fullscreen', 'the browser keeps Escape: one press leaves full screen', error); }); },
    freeEscape: (): void => keys?.unlock?.(),
    escapeIsOurs: (): boolean => held || filledBy() === null,
    onEscape: (listener: () => void): (() => void) => {
      // In the bubble phase, after whatever is open had its turn: a menu or dialog that closes on Escape marks the event taken.
      const onKey = (event: KeyboardEvent): void => { if (event.key === 'Escape' && !event.defaultPrevented) listener(); };
      doc.addEventListener('keydown', onKey);
      return (): void => doc.removeEventListener('keydown', onKey);
    },
  };
}
