/**
 * The topmost dialog's own buttons are on screen without scrolling it.
 *
 * The first screen's step dialogs sized their bodies by a guess at their own header and footer;
 * the profile step outgrew it and "Join" sat partly below the fold at every height, a phone's and a
 * 1440x900 desktop's alike (found live, 2026-12-25 audit). Nothing else here could see it: the
 * button was present, enabled, named, the right size and covered by nothing; it was simply past the
 * bottom of the viewport, behind a second scrollbar.
 *
 * Runs in the page (page.evaluate). Returns one line per button that is not wholly in the viewport.
 */
export function offscreenDialogActions() {
  const dialogs = [...document.querySelectorAll('[role="dialog"]')];
  const dialog = dialogs[dialogs.length - 1];
  if (!dialog) return [];
  const out = [];
  for (const button of dialog.querySelectorAll('button')) {
    if (button.closest('[aria-hidden="true"], [inert]')) continue;
    // Inside a region that scrolls within the dialog: reaching it by scrolling that region is the design.
    let scroller = false;
    for (let node = button.parentElement; node && node !== dialog; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) { scroller = true; break; }
    }
    if (scroller) continue;
    const rect = button.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    if (rect.top < 0 || rect.bottom > innerHeight + 0.5) {
      const label = (button.getAttribute('aria-label') || button.textContent || '').trim().slice(0, 24);
      out.push(`"${label}" spans ${Math.round(rect.top)}-${Math.round(rect.bottom)}px of a ${innerHeight}px viewport`);
    }
  }
  return out;
}
