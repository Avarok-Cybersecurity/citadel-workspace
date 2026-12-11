/** What the mobile-chrome scenarios put on the page for checks-mobile-chrome.mjs to drive. */
interface Window {
  /** The on-screen keyboard: the visible height and its offset into the layout viewport, or null for closed. */
  __keyboard?: (height: number | null, offsetTop: number) => void;
}

/** The Network Information API: Chromium only, so optional. */
interface Navigator {
  readonly connection?: EventTarget;
}
